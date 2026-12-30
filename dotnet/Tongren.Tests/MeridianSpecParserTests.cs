using System.Text.Json;
using Tongren;
using Xunit;

namespace Tongren.Tests;

public sealed class MeridianSpecParserTests
{
    [Fact]
    public void ParsesExtendedTcmMeridianSpecAndTransformsText()
    {
        var json = """
            {
              "preset": "twelve",
              "mode": "sinew",
              "frame": "tight",
              "side": "left",
              "showLabels": true,
              "style": "bronze",
              "meridians": ["lu", "cv"],
              "focusMeridian": "lu",
              "focusPoint": "LU1",
              "referencePoints": ["LU5", "-LI20"],
              "view": "front-left",
              "showInternal": true,
              "showGuides": true,
              "opacity": 0.72,
              "routeLoop": true,
              "routeStyle": "flow",
              "routeColor": "#e8c66a",
              "disclaimer": "学习示意。",
              "originalPlate": {
                "src": "book/fig-1.webp",
                "alt": "原图",
                "width": 520,
                "height": 740,
                "scene": "第 1 页"
              },
              "steps": [
                {
                  "id": "s1",
                  "label": "肺经起于中焦",
                  "tag": "手太阴",
                  "meridians": ["lu"],
                  "points": ["LU11", "EX-SISHENCONG"],
                  "referencePoints": ["LU5"],
                  "landmark": "lower-dantian",
                  "view": "top",
                  "frame": "tight",
                  "side": "both",
                  "showInternal": true,
                  "showLabels": true,
                  "paths": [{"nodes": ["LU11", "ORG:fei", "ANAT:qianfaji"], "kind": "sinew", "width": 1.4, "color": "#5ee6a8", "dashed": false, "label": "经筋带"}],
                  "callouts": [{"at": "ORG:fei", "text": "肺气聚集", "kind": "organ"}],
                  "brackets": [{"from": "ANAT:qianfaji", "to": "ANAT:houfaji", "label": "前后发际 12寸", "style": "arc", "offset": 0.25}],
                  "organs": ["fei", "ge"],
                  "zones": ["taiyin"],
                  "detail": "沿前臂上行结聚于缺盆。",
                  "quote": "肺手太陰之脈，起於中焦。"
                }
              ]
            }
            """;

        using var doc = JsonDocument.Parse(json);
        var spec = MeridianSpecParser.Parse(doc.RootElement, "demo.spec");

        Assert.Equal("sinew", spec.Mode);
        Assert.Equal("bronze", spec.Style);
        Assert.Equal(["lu", "cv"], spec.Meridians);
        Assert.NotNull(spec.OriginalPlate);
        Assert.Equal("book/fig-1.webp", spec.OriginalPlate!.Src);
        Assert.Single(spec.Steps);
        Assert.Equal(["fei", "ge"], spec.Steps[0].Organs);
        Assert.Equal(["taiyin"], spec.Steps[0].Zones);

        var converted = MeridianSpecParser.TransformText(
            spec,
            s => $"[L]{s}",
            q => $"[Q]{q}");
        Assert.Equal("[L]学习示意。", converted.Disclaimer);
        Assert.Equal("[L]原图", converted.OriginalPlate!.Alt);
        Assert.Equal("[L]肺经起于中焦", converted.Steps[0].Label);
        Assert.Equal("[Q]肺手太陰之脈，起於中焦。", converted.Steps[0].Quote);
        Assert.Equal("[L]经筋带", converted.Steps[0].Paths![0].Label);
        Assert.Equal("[L]肺气聚集", converted.Steps[0].Callouts![0].Text);
        Assert.Equal("[L]前后发际 12寸", converted.Steps[0].Brackets![0].Label);
    }

    [Theory]
    [InlineData("""{"meridians":["bad"],"steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "未知经脉")]
    [InlineData("""{"meridians":["lu"],"style":"wood","steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "style")]
    [InlineData("""{"meridians":["lu"],"focusPoint":"bad","steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "focusPoint")]
    [InlineData("""{"meridians":["lu"],"opacity":1.5,"steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "opacity")]
    [InlineData("""{"meridians":["lu"],"steps":[{"id":"a","label":"x","landmark":"unknown-spot","detail":"d","quote":"q"}]}""", "landmark")]
    [InlineData("""{"meridians":[],"mode":"invalid","steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "mode")]
    [InlineData("""{"meridians":[],"view":"diagonal","steps":[{"id":"a","label":"x","detail":"d","quote":"q"}]}""", "view")]
    [InlineData("""{"meridians":[],"steps":[{"id":"a","label":"x","organs":["unknown"],"detail":"d","quote":"q"}]}""", "未知脏腑")]
    [InlineData("""{"meridians":[],"steps":[{"id":"a","label":"x","zones":["unknown"],"detail":"d","quote":"q"}]}""", "未知皮部")]
    [InlineData("""{"meridians":[],"steps":[{"id":"a","label":"x","paths":[{"nodes":["BAD_NODE"],"kind":"sinew"}],"detail":"d","quote":"q"}]}""", "无效节点")]
    public void RejectsInvalidSpec(string json, string expectedMessage)
    {
        using var doc = JsonDocument.Parse(json);
        var ex = Assert.Throws<InvalidDataException>(() => MeridianSpecParser.Parse(doc.RootElement, "test.spec"));
        Assert.Contains(expectedMessage, ex.Message);
    }

    [Fact]
    public void InvokesCustomOriginalPlateValidator()
    {
        var json = """
            {
              "meridians": [],
              "originalPlate": {"src": "other/fig.webp", "alt": "图", "width": 400, "height": 400},
              "steps": [{"id": "a", "label": "x", "detail": "d", "quote": ""}]
            }
            """;
        using var doc = JsonDocument.Parse(json);
        var ex = Assert.Throws<InvalidDataException>(() =>
            MeridianSpecParser.Parse(doc.RootElement, "test.spec", (src, ctx) =>
            {
                if (!src.StartsWith("allowed/", StringComparison.Ordinal))
                    throw new InvalidDataException($"{ctx}.src 不合安全媒体路径。");
            }));
        Assert.Contains("安全媒体路径", ex.Message);
    }
}
