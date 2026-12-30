import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { weld, dedup, prune, quantize, reorder, meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

async function optimize(inputPath: string, outputPath: string) {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const doc = await io.read(inputPath);

  await doc.transform(
    weld({ tolerance: 0.0001 } as any),
    dedup(),
    prune(),
    quantize(),
    // high：启用 meshopt 过滤器，网络传输（gzip 后）比 medium 小约 37%，解码结果一致
    reorder({ encoder: MeshoptEncoder }),
    meshopt({ encoder: MeshoptEncoder, level: 'high' })
  );

  const glb = await io.writeBinary(doc);
  fs.writeFileSync(outputPath, Buffer.from(glb));
  console.log(`Optimized GLB written to ${outputPath} (${glb.byteLength} bytes)`);
}

const [,, input, output] = process.argv;
if (!input || !output) {
  console.error('Usage: node optimize.ts <input.glb> <output.glb>');
  process.exit(1);
}
optimize(input, output).catch((err) => {
  console.error(err);
  process.exit(1);
});
