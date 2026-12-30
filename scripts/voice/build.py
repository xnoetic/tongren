#!/usr/bin/env python3
"""Build audio speech files for meridian atlas using edge-tts."""

import asyncio
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import edge_tts

VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "-8%"
MAX_RETRIES = 5

def to_chinese_num(n: int) -> str:
    units = ['', '十', '百']
    digits = '零一二三四五六七八九'
    if n < 10:
        return digits[n]
    elif n < 20:
        return '十' + (digits[n % 10] if n % 10 != 0 else '')
    elif n < 100:
        tens = n // 10
        rem = n % 10
        return digits[tens] + '十' + (digits[rem] if rem != 0 else '')
    return str(n)

def parse_mp3_duration(data: bytes) -> int:
    bitrates_v1_l3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
    bitrates_v2_l3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
    sample_rates = {
        0: [11025, 12000, 8000],
        2: [22050, 24000, 16000],
        3: [44100, 48000, 32000],
    }

    i = 0
    total_samples = 0
    sample_rate = 0

    if data.startswith(b'ID3'):
        size = ((data[6] & 0x7F) << 21) | ((data[7] & 0x7F) << 14) | ((data[8] & 0x7F) << 7) | (data[9] & 0x7F)
        i = 10 + size

    while i < len(data) - 4:
        if data[i] == 0xFF and (data[i + 1] & 0xE0) == 0xE0:
            header = (data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]
            mpeg_ver = (header >> 19) & 0x03
            layer = (header >> 17) & 0x03
            bitrate_idx = (header >> 12) & 0x0F
            sr_idx = (header >> 10) & 0x03
            padding = (header >> 9) & 0x01

            if mpeg_ver != 1 and layer == 1 and bitrate_idx not in (0, 15) and sr_idx != 3:
                sr = sample_rates[mpeg_ver][sr_idx]
                sample_rate = sr
                br = (bitrates_v1_l3 if mpeg_ver == 3 else bitrates_v2_l3)[bitrate_idx] * 1000
                samples_per_frame = 1152 if mpeg_ver == 3 else 576
                frame_len = (samples_per_frame * br // (8 * sr)) + padding
                if frame_len <= 0:
                    i += 1
                    continue
                total_samples += samples_per_frame
                i += frame_len
                continue
        i += 1

    if sample_rate > 0 and total_samples > 0:
        return int(round(total_samples * 1000 / sample_rate))
    return 0

def build_pronunciation_map(atlas: dict) -> dict:
    pron_map = {}
    m_map = {m['id']: m for m in atlas['meridians']}

    for pid, pt in sorted(atlas['points'].items()):
        m = m_map[pt['meridianId']]
        orig_name = pt['name']
        order_cn = to_chinese_num(pt['order'])
        new_name = orig_name

        # 1. 俞 -> 输 (shū)
        if '俞' in new_name:
            new_name = new_name.replace('俞', '输')

        # 2. 都 -> 督 (dū)
        if '都' in new_name:
            new_name = new_name.replace('都', '督')

        # 3. 臑 -> 闹
        if '臑' in new_name:
            new_name = new_name.replace('臑', '闹')

        # 4. 曲 (qū) -> 区
        if '曲' in new_name:
            new_name = new_name.replace('曲', '区')

        # 5. 少 -> 绍
        if pid in ['LU11', 'HT3', 'HT8', 'HT9', 'SI1']:
            new_name = new_name.replace('少', '绍')

        # 6. 髎 -> 辽
        if '髎' in new_name:
            new_name = new_name.replace('髎', '辽')

        # 7. 郄 -> 细
        if '郄' in new_name:
            new_name = new_name.replace('郄', '细')

        # 8. 其它特例穴名
        if pid == 'GB8':
            new_name = new_name.replace('率谷', '帅谷')
        elif pid == 'GV14':
            new_name = '大追'
        elif pid == 'GV28':
            new_name = '银交'
        elif pid == 'BL45':
            new_name = '意喜'
        elif pid == 'GV1':
            new_name = '常强'
        elif pid == 'TE18':
            new_name = '炽脉'
        elif pid == 'BL61':
            new_name = '仆餐'
        elif pid == 'CV17':
            new_name = '淡中'
        elif pid == 'LR5':
            new_name = '离沟'
        elif pid == 'LR2':
            new_name = '形间'
        elif pid == 'TE12':
            new_name = '消洛'

        if new_name != orig_name:
            pron_map[pid] = f"{new_name}。"

    return pron_map

async def synthesize_one(text: str, out_path: Path) -> int:
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            communicate = edge_tts.Communicate(text, VOICE, rate=RATE)
            audio_data = bytearray()
            async for chunk in communicate.stream():
                if chunk['type'] == 'audio':
                    audio_data.extend(chunk['data'])
            if not audio_data:
                raise ValueError("Empty audio received from edge-tts")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(audio_data)
            duration_ms = parse_mp3_duration(bytes(audio_data))
            return duration_ms
        except Exception as e:
            if attempt == MAX_RETRIES:
                print(f"[ERROR] Failed to synthesize '{text}' after {MAX_RETRIES} attempts: {e}")
                raise
            backoff = 2 ** attempt
            print(f"[WARN] Error synthesizing '{text}': {e}. Retrying in {backoff}s (attempt {attempt}/{MAX_RETRIES})...")
            await asyncio.sleep(backoff)
    return 0

def hashed_name(entry: dict, out_file: Path) -> None:
    """给语音文件名加内容指纹（p/LU1.3f2a9c1d.mp3）：语音内容一变，地址随之变化，
    浏览器与 CDN 的长缓存不会继续播放旧语音。"""
    digest = hashlib.sha256(out_file.read_bytes()).hexdigest()[:8]
    target = out_file.with_name(f"{out_file.stem.split('.')[0]}.{digest}.mp3")
    if target != out_file:
        out_file.replace(target)
    entry['file'] = f"{target.parent.name}/{target.name}"


async def main():
    root = Path(__file__).resolve().parent.parent.parent
    atlas_path = root / 'dist' / 'atlas.json'
    routes_path = root / 'dist' / 'wake-routes.json'
    audio_dir = root / 'assets' / 'voice'
    manifest_path = audio_dir / 'manifest.json'
    pron_file = root / 'scripts' / 'voice' / 'pronunciation.json'

    with open(atlas_path, encoding='utf-8') as f:
        atlas = json.load(f)

    # 1. Pronunciation map
    pron_map = build_pronunciation_map(atlas)
    pron_file.parent.mkdir(parents=True, exist_ok=True)
    with open(pron_file, 'w', encoding='utf-8') as f:
        json.dump(pron_map, f, ensure_ascii=False, indent=2)
    print(f"Written {len(pron_map)} pronunciation overrides to {pron_file}")

    # Load existing manifest for resume
    manifest = {'voice': VOICE, 'rate': RATE, 'points': {}, 'meridians': {}, 'clips': {}}
    if manifest_path.exists():
        try:
            with open(manifest_path, encoding='utf-8') as f:
                loaded = json.load(f)
                if loaded.get('voice') == VOICE and loaded.get('rate') == RATE:
                    manifest = loaded
        except Exception as e:
            print(f"Warning: could not read existing manifest ({e}), starting fresh")

    # Prepare all tasks
    m_map = {m['id']: m for m in atlas['meridians']}
    tasks = []

    # 语音只念穴名，不再播报经脉介绍
    manifest['meridians'] = {}
    manifest.setdefault('clips', {})

    # Acupoints
    for pid, pt in sorted(atlas['points'].items()):
        m = m_map[pt['meridianId']]
        orig_name = pt['name']
        order_cn = to_chinese_num(pt['order'])
        target_text = pron_map.get(pid, f"{orig_name}。")
        out_file = audio_dir / 'p' / f"{pid}.mp3"
        rel_file = f"p/{pid}.mp3"
        tasks.append(('point', pid, target_text, out_file, rel_file))

    # Wake-route clips（八髎、渊腋+膺窗、肩峰、胯部、脚后跟）；文字已在 yml 里做读音替换，原样合成
    clip_ids = []
    if routes_path.exists():
        with open(routes_path, encoding='utf-8') as f:
            wake_routes = json.load(f)
        for clip_id, clip in sorted(wake_routes.get('clips', {}).items()):
            clip_ids.append(clip_id)
            tasks.append(('clip', clip_id, clip['text'], audio_dir / 'c' / f"{clip_id}.mp3", f"c/{clip_id}.mp3"))

    # 清单里有、但 wake-routes.json 里已经没有的 clip：删掉条目与文件
    for stale_id in sorted(set(manifest['clips']) - set(clip_ids)):
        stale = manifest['clips'].pop(stale_id)
        stale_file = audio_dir / stale.get('file', '')
        if stale.get('file') and stale_file.exists():
            stale_file.unlink()
        print(f"Removed stale clip: {stale_id}")

    # Execute with concurrency control
    sem = asyncio.Semaphore(5)
    total = len(tasks)
    completed = 0
    skipped = 0

    async def worker(kind, item_id, text, out_file: Path, rel_file: str):
        nonlocal completed, skipped
        async with sem:
            # Check if file exists and manifest has matching entry WITH THE SAME TEXT
            if kind == 'point':
                m_dict = manifest['points']
            elif kind == 'clip':
                m_dict = manifest['clips']
            else:
                m_dict = manifest['meridians']
            existing = m_dict.get(item_id)
            if existing and existing.get('text') == text and existing.get('ms', 0) > 0:
                current = audio_dir / existing['file']
                if current.exists() and current.stat().st_size > 0:
                    # 已生成且文本未变：只补齐内容指纹文件名
                    hashed_name(existing, current)
                    skipped += 1
                    return

            duration_ms = await synthesize_one(text, out_file)
            m_dict[item_id] = {'file': rel_file, 'text': text, 'ms': duration_ms}
            hashed_name(m_dict[item_id], out_file)
            completed += 1
            if (completed + skipped) % 25 == 0 or (completed + skipped) == total:
                print(f"Progress: {completed + skipped}/{total} (generated: {completed}, skipped: {skipped})")

    # Run in batches
    batch_size = 20
    for i in range(0, len(tasks), batch_size):
        batch = tasks[i : i + batch_size]
        await asyncio.gather(*[worker(*item) for item in batch])
        # Save manifest periodically
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        with open(manifest_path, 'w', encoding='utf-8') as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)

    # Final manifest save
    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    total_size = sum(f.stat().st_size for f in audio_dir.glob('**/*.mp3'))
    total_files = len(list(audio_dir.glob('**/*.mp3')))
    print(f"\nFinished voice generation!")
    print(f"Total audio files: {total_files}")
    print(f"Total audio size: {total_size} bytes ({total_size / 1024 / 1024:.2f} MB)")
    print(f"Manifest written to {manifest_path}")

if __name__ == '__main__':
    asyncio.run(main())
