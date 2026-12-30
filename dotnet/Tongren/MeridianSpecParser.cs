using System.Text.Json;
using System.Text.RegularExpressions;

namespace Tongren;

/// <summary>铜人（Tongren）声明式 MeridianSpec 的强类型解析、受控词表校验与文本转换工具。</summary>
public static partial class MeridianSpecParser
{
    public static readonly IReadOnlySet<string> AllowedMeridianIds = new HashSet<string>(StringComparer.Ordinal)
    {
        "lu", "li", "st", "sp", "ht", "si", "bl", "ki", "pc", "te", "gb", "lr",
        "cv", "gv", "chong", "dai", "yinqiao", "yangqiao", "yinwei", "yangwei",
    };

    public static readonly IReadOnlySet<string> AllowedPresets = new HashSet<string>(StringComparer.Ordinal)
    {
        "twelve", "extraordinary", "rendu", "custom",
    };

    public static readonly IReadOnlySet<string> AllowedStyles = new HashSet<string>(StringComparer.Ordinal)
    {
        "realistic", "jade", "bronze",
    };

    public static readonly IReadOnlySet<string> AllowedViews = new HashSet<string>(StringComparer.Ordinal)
    {
        "front", "back", "left", "right", "reset",
        "top", "bottom", "front-left", "front-right", "back-left", "back-right",
    };

    public static readonly IReadOnlySet<string> AllowedModes = new HashSet<string>(StringComparer.Ordinal)
    {
        "meridian", "sinew", "divergent", "cutaneous", "points", "measure", "region",
    };

    public static readonly IReadOnlySet<string> AllowedFrames = new HashSet<string>(StringComparer.Ordinal)
    {
        "whole", "tight",
    };

    public static readonly IReadOnlySet<string> AllowedSides = new HashSet<string>(StringComparer.Ordinal)
    {
        "left", "right", "both",
    };

    public static readonly IReadOnlySet<string> AllowedPathKinds = new HashSet<string>(StringComparer.Ordinal)
    {
        "meridian", "sinew", "fan", "divergent-yin", "divergent-yang", "branch", "collateral",
    };

    public static readonly IReadOnlySet<string> AllowedCalloutKinds = new HashSet<string>(StringComparer.Ordinal)
    {
        "primary", "knot", "reference", "region", "organ",
    };

    public static readonly IReadOnlySet<string> AllowedBracketStyles = new HashSet<string>(StringComparer.Ordinal)
    {
        "linear", "arc",
    };

    public static readonly IReadOnlySet<string> AllowedCutaneousZones = new HashSet<string>(StringComparer.Ordinal)
    {
        "taiyang", "yangming", "shaoyang", "taiyin", "shaoyin", "jueyin",
    };

    public static readonly IReadOnlySet<string> AllowedTcmOrgans = new HashSet<string>(StringComparer.Ordinal)
    {
        "fei", "xin", "xinbao", "ge", "gan", "dan", "wei", "pi", "dachang", "xiaochang",
        "shen", "pangguang", "sanjiao", "shangjiao", "zhongjiao", "xiajiao",
        "hou", "yan", "xiongzhong", "xiongjinei", "yaojinei", "baogong", "gang",
        "nao", "muxi", "erzhong", "sheben",
    };

    public static readonly IReadOnlySet<string> AllowedRouteStyles = new HashSet<string>(StringComparer.Ordinal)
    {
        "dashed", "flow", "none",
    };

    public static readonly IReadOnlySet<string> AllowedLandmarks = new HashSet<string>(StringComparer.Ordinal)
    {
        "huiyin", "weilv", "lower-dantian", "qihai", "guanyuan", "shenque",
        "mingmen", "huangting", "jiaji", "jianggong", "zhonglou", "yuzhen",
        "niwan", "xuanguan", "queqiao", "baihui", "yongquan", "laogong",
        "cunkou", "renying", "fuyang",
    };

    /// <summary>
    /// 解析并严格校验 JSON 形式的 MeridianSpec。
    /// validateOriginalPlateSrc 可选，用于宿主校验 originalPlate.src 的安全媒体路径规则（参数：src, fieldContext）。
    /// </summary>
    public static MeridianSpec Parse(
        JsonElement el,
        string ctx = "spec",
        Action<string, string>? validateOriginalPlateSrc = null)
    {
        RequireObject(el, ctx);
        var preset = OptionalString(el, "preset", ctx);
        if (preset is not null && !AllowedPresets.Contains(preset))
            throw new InvalidDataException($"{ctx}.preset「{preset}」须为 twelve、extraordinary、rendu 或 custom。");

        var mode = OptionalString(el, "mode", ctx);
        if (mode is not null && !AllowedModes.Contains(mode))
            throw new InvalidDataException($"{ctx}.mode「{mode}」不支持。");

        var frame = OptionalString(el, "frame", ctx);
        if (frame is not null && !AllowedFrames.Contains(frame))
            throw new InvalidDataException($"{ctx}.frame「{frame}」须为 whole 或 tight。");

        var side = OptionalString(el, "side", ctx);
        if (side is not null && !AllowedSides.Contains(side))
            throw new InvalidDataException($"{ctx}.side「{side}」须为 left、right 或 both。");

        var showLabels = OptionalBool(el, "showLabels", ctx);

        var style = OptionalString(el, "style", ctx);
        if (style is not null && !AllowedStyles.Contains(style))
            throw new InvalidDataException($"{ctx}.style「{style}」须为 realistic、jade 或 bronze。");

        var meridians = RequireStringArray(el, "meridians", ctx, allowEmpty: true);
        foreach (var mid in meridians)
            if (!AllowedMeridianIds.Contains(mid))
                throw new InvalidDataException($"{ctx}.meridians 包含未知经脉「{mid}」。");

        var focusMeridian = OptionalString(el, "focusMeridian", ctx);
        if (focusMeridian is not null && !AllowedMeridianIds.Contains(focusMeridian))
            throw new InvalidDataException($"{ctx}.focusMeridian「{focusMeridian}」不是有效经脉 id。");

        var focusPoint = OptionalString(el, "focusPoint", ctx);
        if (focusPoint is not null && !PointOrExtraCode().IsMatch(focusPoint))
            throw new InvalidDataException($"{ctx}.focusPoint「{focusPoint}」不是有效的穴位编号。");

        var referencePoints = OptionalStringArray(el, "referencePoints", ctx);
        if (referencePoints is not null)
            foreach (var rpid in referencePoints)
                if (!PointRefOrOpposite().IsMatch(rpid))
                    throw new InvalidDataException($"{ctx}.referencePoints 包含无效穴位编号「{rpid}」。");

        var view = OptionalString(el, "view", ctx);
        if (view is not null && !AllowedViews.Contains(view))
            throw new InvalidDataException($"{ctx}.view「{view}」无效。");

        var showInternal = OptionalBool(el, "showInternal", ctx);
        var showGuides = OptionalBool(el, "showGuides", ctx);
        var opacity = OptionalDouble(el, "opacity", ctx);
        if (opacity is < 0.15 or > 1.0)
            throw new InvalidDataException($"{ctx}.opacity 须介于 0.15 与 1.0 之间。");

        var routeLoop = OptionalBool(el, "routeLoop", ctx);
        var routeStyle = OptionalString(el, "routeStyle", ctx);
        if (routeStyle is not null && !AllowedRouteStyles.Contains(routeStyle))
            throw new InvalidDataException($"{ctx}.routeStyle「{routeStyle}」须为 dashed、flow 或 none。");

        var routeColor = OptionalString(el, "routeColor", ctx);
        if (routeColor is not null && !HexColor().IsMatch(routeColor))
            throw new InvalidDataException($"{ctx}.routeColor「{routeColor}」须为十六进制颜色。");

        var disclaimer = OptionalString(el, "disclaimer", ctx);

        MeridianOriginalPlate? originalPlate = null;
        if (el.TryGetProperty("originalPlate", out var origEl) && origEl.ValueKind != JsonValueKind.Null)
        {
            var octx = $"{ctx}.originalPlate";
            RequireObject(origEl, octx);
            var src = RequireString(origEl, "src", octx);
            validateOriginalPlateSrc?.Invoke(src, octx);
            originalPlate = new MeridianOriginalPlate(
                src,
                RequireString(origEl, "alt", octx),
                RequireIntRange(origEl, "width", 100, 4096, octx),
                RequireIntRange(origEl, "height", 100, 4096, octx),
                OptionalString(origEl, "scene", octx));
        }

        var stepsEl = RequireNonEmptyArray(el, "steps", ctx);
        var steps = new List<MeridianStep>();
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var i = 0;
        foreach (var st in stepsEl.EnumerateArray())
        {
            var stCtx = $"{ctx}.steps[{i++}]";
            RequireObject(st, stCtx);
            var id = RequireString(st, "id", stCtx);
            if (!ids.Add(id))
                throw new InvalidDataException($"{ctx}.steps 存在重复 id「{id}」。");

            var stMeridians = OptionalStringArray(st, "meridians", stCtx);
            if (stMeridians is not null)
                foreach (var mid in stMeridians)
                    if (!AllowedMeridianIds.Contains(mid))
                        throw new InvalidDataException($"{stCtx}.meridians 包含未知经脉「{mid}」。");

            var stPoints = OptionalStringArray(st, "points", stCtx);
            if (stPoints is not null)
                foreach (var pid in stPoints)
                    if (!PointOrExtraCode().IsMatch(pid))
                        throw new InvalidDataException($"{stCtx}.points 包含无效穴位编号「{pid}」。");

            var stRefPoints = OptionalStringArray(st, "referencePoints", stCtx);
            if (stRefPoints is not null)
                foreach (var rpid in stRefPoints)
                    if (!PointRefOrOpposite().IsMatch(rpid))
                        throw new InvalidDataException($"{stCtx}.referencePoints 包含无效穴位编号「{rpid}」。");

            var landmark = OptionalString(st, "landmark", stCtx);
            if (landmark is not null && !AllowedLandmarks.Contains(landmark))
                throw new InvalidDataException($"{stCtx}.landmark「{landmark}」不在受控关窍列表中。");

            var stView = OptionalString(st, "view", stCtx);
            if (stView is not null && !AllowedViews.Contains(stView))
                throw new InvalidDataException($"{stCtx}.view「{stView}」无效。");

            var stFrame = OptionalString(st, "frame", stCtx);
            if (stFrame is not null && !AllowedFrames.Contains(stFrame))
                throw new InvalidDataException($"{stCtx}.frame「{stFrame}」须为 whole 或 tight。");

            var stSide = OptionalString(st, "side", stCtx);
            if (stSide is not null && !AllowedSides.Contains(stSide))
                throw new InvalidDataException($"{stCtx}.side「{stSide}」须为 left、right 或 both。");

            var stShowLabels = OptionalBool(st, "showLabels", stCtx);

            List<MeridianPathSpec>? stPaths = null;
            if (st.TryGetProperty("paths", out var pathsEl) && pathsEl.ValueKind != JsonValueKind.Null)
            {
                if (pathsEl.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException($"{stCtx}.paths 须为数组。");
                stPaths = [];
                var pi = 0;
                foreach (var pEl in pathsEl.EnumerateArray())
                {
                    var pctx = $"{stCtx}.paths[{pi++}]";
                    RequireObject(pEl, pctx);
                    var pNodes = RequireStringArray(pEl, "nodes", pctx, allowEmpty: false);
                    foreach (var nref in pNodes)
                        if (!TcmNodeRef().IsMatch(nref))
                            throw new InvalidDataException($"{pctx}.nodes 包含无效节点「{nref}」。");
                    var pKind = OptionalString(pEl, "kind", pctx);
                    if (pKind is not null && !AllowedPathKinds.Contains(pKind))
                        throw new InvalidDataException($"{pctx}.kind「{pKind}」不支持。");
                    var pWidth = OptionalDouble(pEl, "width", pctx);
                    if (pWidth is <= 0 or > 5.0)
                        throw new InvalidDataException($"{pctx}.width 须介于 0 与 5 之间。");
                    var pColor = OptionalString(pEl, "color", pctx);
                    if (pColor is not null && !HexColor().IsMatch(pColor))
                        throw new InvalidDataException($"{pctx}.color「{pColor}」须为十六进制颜色。");
                    stPaths.Add(new MeridianPathSpec(
                        pNodes, pKind, pWidth, pColor,
                        OptionalBool(pEl, "dashed", pctx),
                        OptionalString(pEl, "label", pctx)));
                }
            }

            List<MeridianCalloutSpec>? stCallouts = null;
            if (st.TryGetProperty("callouts", out var calloutsEl) && calloutsEl.ValueKind != JsonValueKind.Null)
            {
                if (calloutsEl.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException($"{stCtx}.callouts 须为数组。");
                stCallouts = [];
                var ci = 0;
                foreach (var cEl in calloutsEl.EnumerateArray())
                {
                    var cctx = $"{stCtx}.callouts[{ci++}]";
                    RequireObject(cEl, cctx);
                    var at = RequireString(cEl, "at", cctx);
                    if (!TcmNodeRef().IsMatch(at))
                        throw new InvalidDataException($"{cctx}.at「{at}」不是有效节点。");
                    var cKind = OptionalString(cEl, "kind", cctx);
                    if (cKind is not null && !AllowedCalloutKinds.Contains(cKind))
                        throw new InvalidDataException($"{cctx}.kind「{cKind}」不支持。");
                    stCallouts.Add(new MeridianCalloutSpec(at, RequireString(cEl, "text", cctx), cKind));
                }
            }

            List<MeridianBracketSpec>? stBrackets = null;
            if (st.TryGetProperty("brackets", out var bracketsEl) && bracketsEl.ValueKind != JsonValueKind.Null)
            {
                if (bracketsEl.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException($"{stCtx}.brackets 须为数组。");
                stBrackets = [];
                var bi = 0;
                foreach (var bEl in bracketsEl.EnumerateArray())
                {
                    var bctx = $"{stCtx}.brackets[{bi++}]";
                    RequireObject(bEl, bctx);
                    var from = RequireString(bEl, "from", bctx);
                    var to = RequireString(bEl, "to", bctx);
                    if (!TcmNodeRef().IsMatch(from)) throw new InvalidDataException($"{bctx}.from「{from}」不是有效节点。");
                    if (!TcmNodeRef().IsMatch(to)) throw new InvalidDataException($"{bctx}.to「{to}」不是有效节点。");
                    var bStyle = OptionalString(bEl, "style", bctx);
                    if (bStyle is not null && !AllowedBracketStyles.Contains(bStyle))
                        throw new InvalidDataException($"{bctx}.style「{bStyle}」须为 linear 或 arc。");
                    var bOff = OptionalDouble(bEl, "offset", bctx);
                    if (bOff is <= 0 or > 1.0)
                        throw new InvalidDataException($"{bctx}.offset 须介于 0 与 1 之间。");
                    stBrackets.Add(new MeridianBracketSpec(from, to, RequireString(bEl, "label", bctx), bStyle, bOff));
                }
            }

            var stOrgans = OptionalStringArray(st, "organs", stCtx);
            if (stOrgans is not null)
                foreach (var org in stOrgans)
                    if (!AllowedTcmOrgans.Contains(org))
                        throw new InvalidDataException($"{stCtx}.organs 包含未知脏腑「{org}」。");

            var stZones = OptionalStringArray(st, "zones", stCtx);
            if (stZones is not null)
                foreach (var z in stZones)
                    if (!AllowedCutaneousZones.Contains(z))
                        throw new InvalidDataException($"{stCtx}.zones 包含未知皮部「{z}」。");

            steps.Add(new MeridianStep(
                id,
                RequireString(st, "label", stCtx),
                OptionalString(st, "tag", stCtx),
                stMeridians,
                stPoints,
                landmark,
                stView,
                OptionalBool(st, "showInternal", stCtx),
                RequireString(st, "detail", stCtx),
                RequireStringAllowEmpty(st, "quote", stCtx),
                stRefPoints,
                stFrame,
                stSide,
                stShowLabels,
                stPaths,
                stCallouts,
                stBrackets,
                stOrgans,
                stZones));
        }

        return new MeridianSpec(
            preset, style, meridians, focusMeridian, focusPoint, view,
            showInternal, showGuides, opacity, routeLoop, routeStyle, routeColor, disclaimer, steps,
            mode, frame, side, showLabels, referencePoints, originalPlate);
    }

    /// <summary>按宿主规则转换展示文案与典籍引文（例如简繁切换），不改动编码、穴位 ID 与几何参数。</summary>
    public static MeridianSpec TransformText(
        MeridianSpec spec,
        Func<string, string> convertLabel,
        Func<string, string> convertQuote) =>
        spec with
        {
            Disclaimer = spec.Disclaimer is null ? null : convertLabel(spec.Disclaimer),
            OriginalPlate = spec.OriginalPlate is null ? null : spec.OriginalPlate with
            {
                Alt = convertLabel(spec.OriginalPlate.Alt),
                Scene = spec.OriginalPlate.Scene is null ? null : convertLabel(spec.OriginalPlate.Scene),
            },
            Steps = [.. spec.Steps.Select(s => s with
            {
                Label = convertLabel(s.Label),
                Tag = s.Tag is null ? null : convertLabel(s.Tag),
                Detail = convertLabel(s.Detail),
                Quote = convertQuote(s.Quote),
                Paths = s.Paths is null ? null : [.. s.Paths.Select(p => p with { Label = p.Label is null ? null : convertLabel(p.Label) })],
                Callouts = s.Callouts is null ? null : [.. s.Callouts.Select(c => c with { Text = convertLabel(c.Text) })],
                Brackets = s.Brackets is null ? null : [.. s.Brackets.Select(b => b with { Label = convertLabel(b.Label) })],
            })],
        };

    private static void RequireObject(JsonElement el, string ctx)
    {
        if (el.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException($"{ctx} 须为 JSON 对象。");
    }

    private static string RequireString(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"{ctx} 缺少字符串字段 {prop}。");
        var s = val.GetString()!.Trim();
        if (s.Length == 0)
            throw new InvalidDataException($"{ctx}.{prop} 不能为空。");
        return s;
    }

    private static string RequireStringAllowEmpty(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"{ctx} 缺少字符串字段 {prop}。");
        return val.GetString()!.Trim();
    }

    private static string? OptionalString(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind == JsonValueKind.Null) return null;
        if (val.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"{ctx}.{prop} 须为字符串。");
        var s = val.GetString()!.Trim();
        return s.Length == 0 ? null : s;
    }

    private static bool? OptionalBool(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind == JsonValueKind.Null) return null;
        if (val.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            throw new InvalidDataException($"{ctx}.{prop} 须为布尔值。");
        return val.GetBoolean();
    }

    private static double? OptionalDouble(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind == JsonValueKind.Null) return null;
        if (val.ValueKind != JsonValueKind.Number || !val.TryGetDouble(out var n) || !double.IsFinite(n))
            throw new InvalidDataException($"{ctx}.{prop} 须为有限数值。");
        return n;
    }

    private static int RequireIntRange(JsonElement el, string prop, int min, int max, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind != JsonValueKind.Number || !val.TryGetInt32(out var n))
            throw new InvalidDataException($"{ctx} 缺少整数字段 {prop}。");
        if (n < min || n > max)
            throw new InvalidDataException($"{ctx}.{prop} 须介于 {min} 与 {max} 之间。");
        return n;
    }

    private static JsonElement RequireArray(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException($"{ctx} 缺少数组字段 {prop}。");
        return val;
    }

    private static JsonElement RequireNonEmptyArray(JsonElement el, string prop, string ctx)
    {
        var arr = RequireArray(el, prop, ctx);
        if (arr.GetArrayLength() == 0)
            throw new InvalidDataException($"{ctx}.{prop} 不能为空数组。");
        return arr;
    }

    private static List<string> RequireStringArray(JsonElement el, string prop, string ctx, bool allowEmpty)
    {
        var arr = allowEmpty ? RequireArray(el, prop, ctx) : RequireNonEmptyArray(el, prop, ctx);
        var list = new List<string>(arr.GetArrayLength());
        foreach (var item in arr.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String)
                throw new InvalidDataException($"{ctx}.{prop} 的元素须为字符串。");
            var s = item.GetString()!.Trim();
            if (s.Length == 0)
                throw new InvalidDataException($"{ctx}.{prop} 不能包含空字符串。");
            list.Add(s);
        }
        return list;
    }

    private static List<string>? OptionalStringArray(JsonElement el, string prop, string ctx)
    {
        if (!el.TryGetProperty(prop, out var val) || val.ValueKind == JsonValueKind.Null) return null;
        if (val.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException($"{ctx}.{prop} 须为字符串数组。");
        var list = new List<string>(val.GetArrayLength());
        foreach (var item in val.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String)
                throw new InvalidDataException($"{ctx}.{prop} 的元素须为字符串。");
            var s = item.GetString()!.Trim();
            if (s.Length == 0)
                throw new InvalidDataException($"{ctx}.{prop} 不能包含空字符串。");
            list.Add(s);
        }
        return list;
    }

    [GeneratedRegex(@"^(?:[A-Z]{2}\d{1,2}|EX-[A-Z0-9-]+)$")]
    private static partial Regex PointOrExtraCode();

    [GeneratedRegex(@"^-?(?:[A-Z]{2}\d{1,2}|EX-[A-Z0-9-]+)$")]
    private static partial Regex PointRefOrOpposite();

    [GeneratedRegex(@"^-?(?:[A-Z]{2}\d{1,2}|EX-[A-Z0-9-]+|ANAT:[a-z0-9-]+|ORG:[a-z0-9-]+)$")]
    private static partial Regex TcmNodeRef();

    [GeneratedRegex(@"^#[0-9a-fA-F]{6}$")]
    private static partial Regex HexColor();
}
