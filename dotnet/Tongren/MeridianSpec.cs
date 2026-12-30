namespace Tongren;

/// <summary>可选原书图版对照元数据（由宿主按需提供受控媒体路径）。</summary>
public sealed record MeridianOriginalPlate(
    string Src,
    string Alt,
    int Width,
    int Height,
    string? Scene = null);

/// <summary>自定义三维语义路径（经筋宽带/扇面、经别虚实双线、支脉、络脉等）。</summary>
public sealed record MeridianPathSpec(
    IReadOnlyList<string> Nodes,
    string? Kind = null,
    double? Width = null,
    string? Color = null,
    bool? Dashed = null,
    string? Label = null);

/// <summary>挂接在指定穴位、脏腑或解剖标志上的引线注字。</summary>
public sealed record MeridianCalloutSpec(
    string At,
    string Text,
    string? Kind = null);

/// <summary>三维骨度与分寸标尺（直线括号或颅顶弧线标尺）。</summary>
public sealed record MeridianBracketSpec(
    string From,
    string To,
    string Label,
    string? Style = null,
    double? Offset = null);

/// <summary>三维经脉交互图中的单个循行/导览步骤。</summary>
public sealed record MeridianStep(
    string Id,
    string Label,
    string? Tag,
    IReadOnlyList<string>? Meridians,
    IReadOnlyList<string>? Points,
    string? Landmark,
    string? View,
    bool? ShowInternal,
    string Detail,
    string Quote,
    IReadOnlyList<string>? ReferencePoints = null,
    string? Frame = null,
    string? Side = null,
    bool? ShowLabels = null,
    IReadOnlyList<MeridianPathSpec>? Paths = null,
    IReadOnlyList<MeridianCalloutSpec>? Callouts = null,
    IReadOnlyList<MeridianBracketSpec>? Brackets = null,
    IReadOnlyList<string>? Organs = null,
    IReadOnlyList<string>? Zones = null);

/// <summary>铜人（Tongren）三维人体经脉交互图的声明式强类型规格。</summary>
public sealed record MeridianSpec(
    string? Preset,
    string? Style,
    IReadOnlyList<string> Meridians,
    string? FocusMeridian,
    string? FocusPoint,
    string? View,
    bool? ShowInternal,
    bool? ShowGuides,
    double? Opacity,
    bool? RouteLoop,
    string? RouteStyle,
    string? RouteColor,
    string? Disclaimer,
    IReadOnlyList<MeridianStep> Steps,
    string? Mode = null,
    string? Frame = null,
    string? Side = null,
    bool? ShowLabels = null,
    IReadOnlyList<string>? ReferencePoints = null,
    MeridianOriginalPlate? OriginalPlate = null);
