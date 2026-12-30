using System.Text.Json;
using System.Text.RegularExpressions;
using Tongren;
using Xunit;

namespace Tongren.Tests;

public sealed class TongrenAssetsTests
{
    [Fact]
    public void AllFiveEmbeddedAssetsExistAndAreNonEmpty()
    {
        Assert.Equal(5, TongrenAssets.All.Count);
        foreach (var asset in TongrenAssets.All)
        {
            var bytes = TongrenAssets.ReadBytes(asset);
            Assert.True(bytes.Length > 1024, $"{asset.ResourceName} 不应为空");
        }
    }

    [Fact]
    public void EmbeddedAtlasAndTcmJsonHaveCompleteCounts()
    {
        using var atlas = JsonDocument.Parse(TongrenAssets.ReadText(TongrenAssets.AtlasJson));
        Assert.Equal(20, atlas.RootElement.GetProperty("meridians").GetArrayLength());
        Assert.Equal(361, atlas.RootElement.GetProperty("points").EnumerateObject().Count());
        Assert.Equal(309, atlas.RootElement.GetProperty("tour").GetArrayLength());

        using var tcm = JsonDocument.Parse(TongrenAssets.ReadText(TongrenAssets.TcmJson));
        Assert.Equal(70, tcm.RootElement.GetProperty("extraPoints").EnumerateObject().Count());
        Assert.Equal(27, tcm.RootElement.GetProperty("organs").EnumerateObject().Count());
        Assert.Equal(44, tcm.RootElement.GetProperty("anatomy").EnumerateObject().Count());
    }

    [Fact]
    public void EmbeddedBodyGlbHasValidGlbHeader()
    {
        var bytes = TongrenAssets.ReadBytes(TongrenAssets.BodyGlb);
        Assert.True(bytes.Length > 100_000);
        // "glTF" magic header: 0x67 0x6C 0x54 0x46
        Assert.Equal((byte)'g', bytes[0]);
        Assert.Equal((byte)'l', bytes[1]);
        Assert.Equal((byte)'T', bytes[2]);
        Assert.Equal((byte)'F', bytes[3]);
    }

    [Fact]
    public void ViewerJsHasNoSafari164OnlySyntax()
    {
        var js = TongrenAssets.ReadText(TongrenAssets.ViewerJs);
        Assert.DoesNotMatch(new Regex(@"\(\?<[=!]"), js);
        Assert.DoesNotMatch(new Regex(@"\bstatic\s*\{"), js);
    }
}
