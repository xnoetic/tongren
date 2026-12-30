using System.Reflection;
using System.Text;

namespace Tongren;

/// <summary>铜人（Tongren）嵌入程序集的单个浏览器静态资产描述。</summary>
public sealed record TongrenAsset(
    string ResourceName,
    string Stem,
    string Extension,
    string ContentType,
    string FallbackUrl);

/// <summary>读取铜人（Tongren）嵌入程序集的五大懒加载核心资产（引擎脚本、样式、经脉数据、扩展中医空间数据与三维模型）。</summary>
public static class TongrenAssets
{
    public static readonly TongrenAsset ViewerJs = new(
        "Tongren.Assets.meridian-viewer.mjs", "meridian-viewer", "js",
        "application/javascript; charset=utf-8", "/atlas/meridian-viewer.mjs");

    public static readonly TongrenAsset ViewerCss = new(
        "Tongren.Assets.meridian-viewer.css", "meridian-viewer", "css",
        "text/css; charset=utf-8", "/atlas/meridian-viewer.css");

    public static readonly TongrenAsset AtlasJson = new(
        "Tongren.Assets.atlas.json", "meridian-atlas", "json",
        "application/json; charset=utf-8", "/atlas/atlas.json");

    public static readonly TongrenAsset TcmJson = new(
        "Tongren.Assets.atlas-tcm.json", "meridian-tcm", "json",
        "application/json; charset=utf-8", "/atlas/atlas-tcm.json");

    public static readonly TongrenAsset BodyGlb = new(
        "Tongren.Assets.body.glb", "meridian-body", "glb",
        "model/gltf-binary", "/atlas/body.glb");

    public static readonly IReadOnlyList<TongrenAsset> All =
        [ViewerJs, ViewerCss, AtlasJson, TcmJson, BodyGlb];

    private static readonly Assembly Assembly = typeof(TongrenAssets).Assembly;

    public static Stream OpenRead(TongrenAsset asset) =>
        Assembly.GetManifestResourceStream(asset.ResourceName)
            ?? throw new InvalidOperationException($"铜人嵌入资产缺失：{asset.ResourceName}");

    public static byte[] ReadBytes(TongrenAsset asset)
    {
        using var stream = OpenRead(asset);
        using var ms = new MemoryStream(stream.CanSeek ? (int)stream.Length : 0);
        stream.CopyTo(ms);
        return ms.ToArray();
    }

    public static string ReadText(TongrenAsset asset)
    {
        using var stream = OpenRead(asset);
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }
}
