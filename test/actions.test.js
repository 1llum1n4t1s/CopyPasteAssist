"use strict";

/**
 * actions.js の純粋関数と定数（drift 検知を含む）の境界値テスト。
 *
 * 実行: `bun test ./test/actions.test.js`
 *
 * 機能別の正規化・既定値・マージの境界値は actions-*.test.js（color-picker / image-downloader / loupe-volume /
 * normalizers / notebooklm / video / youtube）が持つ。ここに残すのは、
 *   - 小さな純粋関数（VolumeBooster・VideoGamma・VideoFill・Loupe・SearchFixer・ColorPicker・PopupTabs・Amazon・
 *     InstagramCleaner・NotebookLm・BroadcastClock・WikipediaReader の外観検証）の境界値
 *   - 定数・drift（FEATURES 件数・SettingsSchema と StorageKeys / Actions の整合・globalThis の公開名・locale キー）
 * である。外部依存の無い純粋関数なので、ドリフト検知の費用対効果が大きい。
 *
 * cccc 基準: 下の小さな関数は low（max <= 5）が多く新規には書かないが、既存の検証は形だけ整えて残す。
 * 値の表は inspect で名前にし、1 テスト 1 例にしている。
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { inspect } = require("node:util");
const G = require("./_load-actions");

const V = G.VolumeBooster;
const K = G.StorageKeys;
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const readLocale = (lang) => JSON.parse(read(`_locales/${lang}/messages.json`));
/** 値の表の 1 行を、テスト名にできる短い形にする。 */
const show = (value) => inspect(value, { breakLength: Infinity, depth: 2 });

// ---------- YouTube 再生候補（PLAYER_CONTROLS） ----------

describe("PLAYER_CONTROLS.getPlaybackSettings", () => {
  const spec = G.SearchFixer.PLAYER_CONTROLS;
  const stored = () => ({ rate: { values: [1.35], enabled: [false] }, volume: { values: [42], hideSlider: true }, latency: { playbackRate: 1.3 } });
  // 設定を丸ごと plain な値へ写して比較する（凍結された入れ子の配列を含むため）。
  const plain = (value) => JSON.parse(JSON.stringify(value));

  // 旧表示設定（enabled: false・独自の値）を持っていても、候補は既定の一覧に戻り、速度は 2 倍までに絞られる。
  it("旧表示設定は既定の候補に戻り、保存した hideSlider と playbackRate は残る", () => {
    assert.deepStrictEqual(plain(spec.getPlaybackSettings(stored())), {
      latency: {
        enabled: true, playbackRate: 1.3, showPlaybackRate: false, showLatency: false, showHealth: false, showEstimation: false,
        showCurrent: false, smooth: true, smoothThreshold: 3, smoothAuto: true, skip: false, skipThreshold: 300,
      },
      quality: {
        values: ["tiny", "small", "medium", "large", "hd720", "hd1080", "hd1440", "auto", "hd2160"],
        enabled: [true, true, true, true, true, true, true, true, true],
      },
      rate: { values: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 1.75], enabled: [true, true, true, true, true, true, true, true] },
      volume: { values: [0, 25, 50, 75, 100], enabled: [true, true, true, true, true], hideSlider: true, hideVolumeIcon: false },
    });
  });

  it("does not change the stored object", () => {
    const input = stored();
    spec.getPlaybackSettings(input);
    assert.deepStrictEqual(input, stored());
  });
});

describe("PLAYER_CONTROLS.NUMERIC_CHOICES", () => {
  const choices = G.SearchFixer.PLAYER_CONTROLS.NUMERIC_CHOICES;

  it("is frozen", () => {
    assert.equal(Object.isFrozen(choices), true);
  });

  it("has only frozen lists", () => {
    assert.deepStrictEqual(Object.entries(choices).filter(([, values]) => !Object.isFrozen(values)).map(([name]) => name), []);
  });

  it("playbackRate", () => {
    assert.deepStrictEqual([...choices.playbackRate], [1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.5, 1.75, 2]);
  });

  it("smoothThreshold", () => {
    assert.deepStrictEqual([...choices.smoothThreshold], [0, .5, 1, 2, 3, 5, 10, 15, 20, 30, 60, 120]);
  });

  it("skipThreshold", () => {
    assert.deepStrictEqual([...choices.skipThreshold], [1, 3, 5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400, 999999]);
  });
});

// ---------- ロケール整合 ----------

/**
 * FEATURES に機能を足したのに `_locales/{ja,en}/messages.json` のラベル / 説明文を足し忘れると、
 * popup のアコーディオンに「空のトグル行」だけが出る（2026-07-26 に notebookLmSend で実際に発生）。
 * popup.js は FEATURES 駆動で行を自動生成するため、i18n キーの欠落は実行時まで気付けない。
 * ここで機械的に突き合わせて CI で検知する。失敗時は不足したキーの一覧が差分に出る。
 */
describe("_locales labels", () => {
  const ja = readLocale("ja");
  const en = readLocale("en");
  const missingIn = (keys) => keys.flatMap((key) => [["ja", ja], ["en", en]].filter(([, messages]) => !(key in messages)).map(([lang]) => `${lang}: ${key}`));

  for (const [name, prefix, cleaner] of [
    ["SearchFixer", "feat_sf_", G.SearchFixer], ["InstagramCleaner", "feat_ig_", G.InstagramCleaner],
    ["TikTokCleaner", "feat_tt_", G.TikTokCleaner], ["XCleaner", "feat_x_", G.XCleaner],
  ]) {
    it(`every ${name} feature has a label and a description in ja and en`, () => {
      const keys = cleaner.FEATURES.flatMap((feature) => ["_label", "_desc"].map((suffix) => `${prefix}${feature.key}${suffix}`));
      assert.deepStrictEqual(missingIn(keys), []);
    });

    // popup は category id (snake_case) を camelCase 化して `category<CamelId>` を引く。
    it(`every ${name} category has a name in ja and en`, () => {
      const keys = cleaner.CATEGORIES.map((cat) => `category${cat.id.split("_").map((s) => s[0].toUpperCase() + s.slice(1)).join("")}`);
      assert.deepStrictEqual(missingIn(keys), []);
    });
  }
});

// ---------- VolumeBooster ----------

describe("VolumeBooster.normalizeSettings", () => {
  const settingsOf = (bands) => V.normalizeSettings({
    [K.VOLUME_BOOSTER_ENABLED]: true,
    [K.VOLUME_BOOSTER_LAST_GAIN]: "bad",
    [K.VOLUME_BOOSTER_ANTI_CLIP_ENABLED]: 1,
    [K.VOLUME_BOOSTER_NIGHT_MODE_ENABLED]: true,
    [K.VOLUME_BOOSTER_BASS_CUT_ENABLED]: "true",
    [K.VOLUME_BOOSTER_MUTED_ENABLED]: true,
    [K.VOLUME_BOOSTER_EQ_ENABLED]: 1,
    [K.VOLUME_BOOSTER_EQ_GAINS]: bands,
    [K.VOLUME_BOOSTER_EQ_PREAMP]: 99,
  });
  const BANDS = () => [99, -99, "bad", 2.6];

  it("SETTINGS_KEYS is frozen", () => {
    assert.equal(Object.isFrozen(V.SETTINGS_KEYS), true);
  });

  it("SETTINGS_KEYS lists the 9 keys without the equalizer preset", () => {
    assert.deepStrictEqual([...V.SETTINGS_KEYS], [
      "volumeBoosterEnabled", "volumeBoosterLastGain", "volumeBoosterAntiClipEnabled", "volumeBoosterNightModeEnabled",
      "volumeBoosterBassCutEnabled", "volumeBoosterMutedEnabled", "volumeBoosterEqEnabled", "volumeBoosterEqGains", "volumeBoosterEqPreamp",
    ]);
  });

  it("an empty object gets every default", () => {
    assert.deepStrictEqual({ ...V.normalizeSettings({}) }, {
      enabled: false, gain: 100, antiClip: false, nightMode: false, bassCut: false, muted: false, eqEnabled: false,
      eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreamp: 0,
    });
  });

  it("a null stored gain gets the default gain", () => {
    assert.deepStrictEqual({ ...V.normalizeSettings({ [K.VOLUME_BOOSTER_LAST_GAIN]: null }) }, {
      enabled: false, gain: 100, antiClip: false, nightMode: false, bassCut: false, muted: false, eqEnabled: false,
      eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreamp: 0,
    });
  });

  // 文字列の gain は既定値、真偽値でないトグルは OFF、EQ のゲインは丸め・クランプ・0 埋め、プリアンプは 12 に揃える。
  it("a broken stored object is normalized field by field", () => {
    assert.deepStrictEqual({ ...settingsOf(BANDS()) }, {
      enabled: true, gain: 100, antiClip: false, nightMode: true, bassCut: false, muted: true, eqEnabled: false,
      eqGains: [12, -12, 0, 3, 0, 0, 0, 0, 0, 0], eqPreamp: 12,
    });
  });

  it("the equalizer gains are not the stored array", () => {
    const bands = BANDS();
    assert.notEqual(settingsOf(bands).eqGains, bands);
  });

  it("two results do not share the equalizer gains array", () => {
    assert.notEqual(V.normalizeSettings({}).eqGains, V.normalizeSettings({}).eqGains);
  });
});

describe("VolumeBooster.nudgePercent", () => {
  const step = V.NUDGE_STEP;

  it("the step is 10 (paired with the UI label)", () => {
    assert.equal(step, 10);
  });

  // 端は clamp されるだけで範囲外へ出ない。不正値は現在値 / DEFAULT にフォールバックし、NaN を storage へ流さない。
  // 端数は整数へ丸める（storage / slider が整数前提のため）。
  for (const [name, current, delta, expected] of [
    ["up from 100", 100, step, 110],
    ["down from 100", 100, -step, 90],
    ["up at MAX stays at MAX", V.MAX, step, V.MAX],
    ["down at MIN stays at MIN", V.MIN, -step, V.MIN],
    ["up from 295 stops at MAX", 295, step, V.MAX],
    ["down from 5 stops at MIN", 5, -step, V.MIN],
    ["a non-numeric delta keeps the current value", 100, "abc", 100],
    ["a missing delta keeps the current value", 100, undefined, 100],
    ["a non-numeric current value starts from DEFAULT", "abc", step, V.DEFAULT + step],
    ["a fractional delta is rounded", 100, 10.4, 110],
  ]) {
    it(name, () => {
      assert.equal(V.nudgePercent(current, delta), expected);
    });
  }
});

describe("VolumeBooster.clampValue", () => {
  for (const [input, expected] of [
    [150, 150], [0, V.MIN], [-100, V.MIN], [9999, V.MAX], [NaN, V.DEFAULT], ["abc", V.DEFAULT], [undefined, V.DEFAULT],
  ]) {
    it(`${show(input)}`, () => {
      assert.equal(V.clampValue(input), expected);
    });
  }
});

describe("VolumeBooster.isUnityRelease", () => {
  // 100% + 全サブトグル OFF + ミュート OFF + EQ OFF のときだけ release（/rere D-002 単一情報源）。
  const off = { gain: V.UNITY, antiClip: false, nightMode: false, bassCut: false, muted: false, eqEnabled: false };

  it("unity gain with everything off releases", () => {
    assert.equal(V.isUnityRelease(off), true);
  });

  it("a gain other than unity keeps the processing", () => {
    assert.equal(V.isUnityRelease({ ...off, gain: V.UNITY + 50 }), false);
  });

  for (const flag of ["antiClip", "nightMode", "bassCut", "muted", "eqEnabled"]) {
    it(`${flag} on keeps the processing`, () => {
      assert.equal(V.isUnityRelease({ ...off, [flag]: true }), false);
    });
  }
});

describe("VolumeBooster bass cut constants (drift)", () => {
  it("BASS_CUT_STAGES is 2", () => {
    assert.equal(V.BASS_CUT_STAGES, 2);
  });

  it("BASS_CUT_PRESET.frequency is 150", () => {
    assert.equal(V.BASS_CUT_PRESET.frequency, 150);
  });

  // Web Audio の highpass の Q は「共振量を dB 指定」する例外仕様。Butterworth（無共振）は
  // 線形 Q 0.7071 ではなく 20*log10(0.7071) = -3.0103 dB。線形値を入れると 150〜250Hz を
  // +1.4〜+3.5dB ブーストして壁ドン対策が逆効果になるため、dB 表記であることを固定する。
  it("BASS_CUT_PRESET.Q is in decibels (Butterworth)", () => {
    assert.equal(V.BASS_CUT_PRESET.Q, -3.0103);
  });

  // BYPASS は frequency:0 で highpass を実質無効化（ノード抜き差しなしのバイパス方式）。
  it("BASS_CUT_BYPASS.frequency is 0", () => {
    assert.equal(V.BASS_CUT_BYPASS.frequency, 0);
  });

  it("BASS_CUT_BYPASS.Q is in decibels (Butterworth)", () => {
    assert.equal(V.BASS_CUT_BYPASS.Q, -3.0103);
  });
});

// 表示% = 実倍率 の線形一致（対数マッピング撤去の回帰防止）。旧実装は 150% で約 1.196 倍・200% で約 1.43 倍と乖離していた。
describe("VolumeBooster.percentToGain", () => {
  for (const [percent, gain] of [[0, 0], [50, 0.5], [100, 1], [V.MAX, V.MAX / 100], [125, 1.25], [150, 1.5], [200, 2], [250, 2.5], [300, 3]]) {
    it(`${percent}% is ${gain}x`, () => {
      assert.equal(V.percentToGain(percent), gain);
    });
  }
});

describe("VolumeBooster.gainToPercent", () => {
  // 逆関数も 実倍率 → 表示% で線形一致（100% 未満の区間も含む）
  for (const [gain, percent] of [[0.5, 50], [1, 100], [1.5, 150], [2, 200], [3, 300]]) {
    it(`${gain}x is ${percent}%`, () => {
      assert.equal(V.gainToPercent(gain), percent);
    });
  }

  for (const input of [NaN, -1, 0, "abc"]) {
    it(`${show(input)} is MIN`, () => {
      assert.equal(V.gainToPercent(input), V.MIN);
    });
  }
});

describe("VolumeBooster.sliderPositionToPercent", () => {
  // 100..MAX 区間を slider 100..200 (100 段) にマップするので、往復は 1 段あたり 2 percent の解像度で丸まる（125 → 126 など）。
  for (const [percent, back] of [[0, 0], [25, 25], [50, 50], [75, 75], [100, 100], [125, 126], [150, 150], [175, 176], [200, 200], [225, 226], [250, 250], [275, 276], [300, 300]]) {
    it(`${percent}% comes back as ${back}% through the slider`, () => {
      assert.equal(V.sliderPositionToPercent(V.percentToSliderPosition(percent)), back);
    });
  }

  it("the unity slider position is UNITY", () => {
    assert.equal(V.sliderPositionToPercent(V.SLIDER_UNITY), V.UNITY);
  });
});

// 6 キーのいずれかを追加・削除する場合は background.js の cachedVolumeSettings 監視リストと onInstalled 初期化、
// popup.js の storage.local.get / event handler、_locales の文言、ドキュメントの数値を同時に更新する。
describe("StorageKeys.VOLUME_BOOSTER_*", () => {
  // 旧仕様の混入チェック（snake_case や大文字小文字違いの誤キー混入を防ぐ）
  for (const [name, value] of [
    ["ENABLED", "volumeBoosterEnabled"], ["LAST_GAIN", "volumeBoosterLastGain"], ["ANTI_CLIP_ENABLED", "volumeBoosterAntiClipEnabled"],
    ["NIGHT_MODE_ENABLED", "volumeBoosterNightModeEnabled"], ["BASS_CUT_ENABLED", "volumeBoosterBassCutEnabled"],
    ["MUTED_ENABLED", "volumeBoosterMutedEnabled"],
    ["EQ_ENABLED", "volumeBoosterEqEnabled"], ["EQ_GAINS", "volumeBoosterEqGains"],
    ["EQ_PREAMP", "volumeBoosterEqPreamp"], ["EQ_PRESET", "volumeBoosterEqPreset"],
  ]) {
    it(`${name} is ${value}`, () => {
      assert.equal(K[`VOLUME_BOOSTER_${name}`], value);
    });
  }
});

// ---------- VolumeBooster: グラフィックイコライザ ----------

describe("VolumeBooster equalizer bands", () => {
  it("EQ_BANDS are the ten centre frequencies", () => {
    assert.deepStrictEqual([...V.EQ_BANDS], [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
  });

  it("EQ_BAND_COUNT is 10", () => {
    assert.equal(V.EQ_BAND_COUNT, 10);
  });
});

describe("VolumeBooster.clampEqGain", () => {
  for (const [input, expected] of [[6, 6], [12, 12], [-12, -12], [20, 12], [-20, -12], [3.7, 4], [NaN, 0], ["x", 0], [undefined, 0]]) {
    it(`${show(input)}`, () => {
      assert.equal(V.clampEqGain(input), expected);
    });
  }
});

describe("VolumeBooster.clampEqPreamp", () => {
  for (const [input, expected] of [[0, 0], [15, 12], [-15, -12], [undefined, 0]]) {
    it(`${show(input)}`, () => {
      assert.equal(V.clampEqPreamp(input), expected);
    });
  }
});

describe("VolumeBooster.clampEqGains", () => {
  it("an empty list is padded with zeros", () => {
    assert.deepStrictEqual(V.clampEqGains([]), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("null becomes 10 zeros", () => {
    assert.deepStrictEqual(V.clampEqGains(null), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("a string becomes 10 zeros", () => {
    assert.deepStrictEqual(V.clampEqGains("nope"), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("exactly 10 elements are kept", () => {
    assert.deepStrictEqual(V.clampEqGains([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("extra elements are cut at 10", () => {
    assert.deepStrictEqual(V.clampEqGains([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("missing elements are zero and each element is clamped", () => {
    assert.deepStrictEqual(V.clampEqGains([99, -99]), [12, -12, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("VolumeBooster.EQ_PRESETS", () => {
  it("the flat preset is 10 zeros", () => {
    assert.deepStrictEqual([...V.EQ_PRESETS.flat], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("lists the nine presets in order", () => {
    assert.deepStrictEqual(Object.keys(V.EQ_PRESETS), ["flat", "bassBoost", "trebleBoost", "vocal", "loudness", "eargasm", "eargasmKai", "perfect", "perfectKai"]);
  });

  for (const [id, gains] of Object.entries(V.EQ_PRESETS)) {
    it(`${id} has 10 bands`, () => {
      assert.equal(gains.length, 10);
    });

    it(`${id} has every value within EQ_GAIN_MIN..MAX`, () => {
      assert.deepStrictEqual(gains.filter((gain) => gain < V.EQ_GAIN_MIN || gain > V.EQ_GAIN_MAX), []);
    });
  }

  // deep-research (wnhg9pt91) で値確定。drift 検知用に値を固定。値変更時は出典 (CLAUDE.md / PR #27) と整合させること。
  for (const [id, gains] of [
    ["eargasm", [3, 6, 9, 7, 6, 5, 7, 4, 11, 8]],
    ["eargasmKai", [10, 10, 10, 6, 5, 4, 6, 3, 9, 10]],
    ["perfect", [3, 6, 9, 7, 6, 5, 7, 9, 11, 8]],
    ["perfectKai", [-3, 0, 3, 1, 0, -1, 1, 3, 5, 2]],
  ]) {
    it(`the community preset ${id} is fixed`, () => {
      assert.deepStrictEqual([...V.EQ_PRESETS[id]], gains);
    });
  }

  it("perfectKai is perfect lowered by 6 dB in every band", () => {
    assert.deepStrictEqual([...V.EQ_PRESETS.perfectKai], V.EQ_PRESETS.perfect.map((gain) => gain - 6));
  });
});

describe("VolumeBooster.normalizeEqPreset", () => {
  for (const [name, input, expected] of [
    ["a known preset", "bassBoost", "bassBoost"],
    ["custom", V.EQ_PRESET_CUSTOM, "custom"],
    ["an unknown id", "bogus", V.EQ_PRESET_DEFAULT],
    ["undefined", undefined, V.EQ_PRESET_DEFAULT],
  ]) {
    it(name, () => {
      assert.equal(V.normalizeEqPreset(input), expected);
    });
  }
});

describe("VolumeBooster.eqPresetGains", () => {
  it("a known preset returns its gains", () => {
    assert.deepStrictEqual(V.eqPresetGains("flat"), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("the result is a copy, so changing it leaves EQ_PRESETS intact", () => {
    V.eqPresetGains("flat")[0] = 99;
    assert.equal(V.EQ_PRESETS.flat[0], 0);
  });

  it("custom has no gains", () => {
    assert.equal(V.eqPresetGains("custom"), null);
  });

  it("an unknown id has no gains", () => {
    assert.equal(V.eqPresetGains("bogus"), null);
  });
});

// popup.js の buildEqUi が VolumeBooster.EQ_PRESET_I18N_KEYS[id] を参照するので、
// 新しい preset を EQ_PRESETS に追加したら必ず本マップも更新する（drift 検知）。
describe("VolumeBooster.EQ_PRESET_I18N_KEYS", () => {
  it("maps every preset and custom to its volumeEqPreset* key and nothing else", () => {
    assert.deepStrictEqual({ ...V.EQ_PRESET_I18N_KEYS }, {
      flat: "volumeEqPresetFlat", bassBoost: "volumeEqPresetBass", trebleBoost: "volumeEqPresetTreble", vocal: "volumeEqPresetVocal",
      loudness: "volumeEqPresetLoudness", eargasm: "volumeEqPresetEargasm", eargasmKai: "volumeEqPresetEargasmKai",
      perfect: "volumeEqPresetPerfect", perfectKai: "volumeEqPresetPerfectKai", custom: "volumeEqPresetCustom",
    });
  });
});

// ---------- VolumeBooster: Firefox 専用 MES 経路 ----------
// EME_HOSTS / isEmeHost は volume-booster-mes.js（manifest.firefox.json のみから注入される Firefox 専用 content script）が使う。
// Chrome の tabCapture 経路はこれらを一切参照しない。
describe("VolumeBooster.isEmeHost", () => {
  for (const [host, expected] of [
    ["netflix.com", true], ["www.netflix.com", true], ["WWW.NETFLIX.COM", true], ["www.amazon.co.jp", true],
    ["tv.apple.com", true], ["abema.tv", true],
    // 非 EME サイト / suffix を偽装したドメインは false（`(^|\.)` アンカーで防御）。apple.com は tv.apple.com のみが対象。
    ["example.com", false], ["evilnetflix.com", false], ["netflix.com.evil.example", false], ["apple.com", false],
    ["", false], [null, false], [undefined, false], [123, false],
  ]) {
    it(`${show(host)} is ${expected}`, () => {
      assert.equal(V.isEmeHost(host), expected);
    });
  }
});

// ---------- VideoGamma ----------

describe("VideoGamma.clampValue", () => {
  const VG = G.VideoGamma;
  for (const [input, expected] of [
    [1.0, 1.0], [0.5, 0.5], [2.5, 2.5], [-1, VG.MIN], [0.1, VG.MIN], [99, VG.MAX], [NaN, VG.DEFAULT], ["abc", VG.DEFAULT], [undefined, VG.DEFAULT],
  ]) {
    it(`${show(input)}`, () => {
      assert.equal(VG.clampValue(input), expected);
    });
  }
});

describe("VideoGamma slider", () => {
  const VG = G.VideoGamma;
  const positions = [];
  for (let s = VG.SLIDER_MIN; s <= VG.SLIDER_MAX; s += VG.SLIDER_STEP) positions.push(s);

  // 内部 clampValue が 0.01 単位に丸めるため、端数の slider 整数で 1 step ずれる箇所がある。誤差 1 単位以内を許容する。
  it("every slider position survives a round trip within one step", () => {
    const off = positions.filter((s) => Math.abs(VG.valueToSlider(VG.sliderToValue(s)) - s) > 1);
    assert.deepStrictEqual(off, []);
  });

  it("the default position is the default value (1.0)", () => {
    assert.equal(VG.sliderToValue(VG.SLIDER_DEFAULT), VG.DEFAULT);
  });

  // 右端: ガンマ MIN（暗部持ち上げで明るく見える）。左端: ガンマ MAX（暗部潰しで暗く見える）。
  it("the right end is the brightest (MIN gamma)", () => {
    assert.equal(VG.sliderToValue(VG.SLIDER_MAX), VG.MIN);
  });

  it("the left end is the darkest (MAX gamma)", () => {
    assert.equal(VG.sliderToValue(VG.SLIDER_MIN), VG.MAX);
  });
});

describe("VideoGamma.isUnity", () => {
  for (const [input, expected] of [[1.0, true], [1.001, true], [1.01, false], [0.5, false], [2.0, false]]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.VideoGamma.isUnity(input), expected);
    });
  }
});

// ---------- VideoFill（動画黒帯除去） ----------

describe("VideoFill.normalizeMode", () => {
  for (const [input, expected] of [["stretch", "stretch"], ["zoom", "zoom"], ["bogus", "zoom"], [undefined, "zoom"], [null, "zoom"]]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.VideoFill.normalizeMode(input), expected);
    });
  }
});

describe("VideoFill.normalizeTarget", () => {
  for (const [input, expected] of [["21:9", "21:9"], ["3440x1440", "3440x1440"], ["bogus", G.VideoFill.DEFAULT_TARGET], [undefined, G.VideoFill.DEFAULT_TARGET]]) {
    it(`${show(input)}`, () => {
      assert.equal(G.VideoFill.normalizeTarget(input), expected);
    });
  }

  it("DEFAULT_TARGET is one of the presets", () => {
    assert.equal(G.VideoFill.PRESETS.some((p) => p.id === G.VideoFill.DEFAULT_TARGET), true);
  });
});

// ---------- Loupe ----------

describe("Loupe.validateZoom", () => {
  for (const zoom of G.Loupe.ZOOM_LEVELS) {
    it(`the level ${zoom} is kept`, () => {
      assert.equal(G.Loupe.validateZoom(zoom), zoom);
    });
  }

  for (const input of [3.0, 0, -1, NaN, "abc", undefined, null]) {
    it(`${show(input)} falls back to DEFAULT_ZOOM`, () => {
      assert.equal(G.Loupe.validateZoom(input), G.Loupe.DEFAULT_ZOOM);
    });
  }

  // DEFAULT_ZOOM が ZOOM_LEVELS に無いと validateZoom(DEFAULT_ZOOM) が DEFAULT を返す矛盾になる。
  it("ZOOM_LEVELS includes DEFAULT_ZOOM", () => {
    assert.equal(G.Loupe.ZOOM_LEVELS.includes(G.Loupe.DEFAULT_ZOOM), true);
  });
});

describe("Loupe.clampSize", () => {
  const L = G.Loupe;
  for (const [name, input, expected] of [
    ["SIZE_MIN", L.SIZE_MIN, L.SIZE_MIN],
    ["SIZE_MAX", L.SIZE_MAX, L.SIZE_MAX],
    ["SIZE_DEFAULT", L.SIZE_DEFAULT, L.SIZE_DEFAULT],
    ["100 clamps to SIZE_MIN", 100, L.SIZE_MIN],
    ["0 clamps to SIZE_MIN", 0, L.SIZE_MIN],
    ["SIZE_MAX + 100 clamps to SIZE_MAX", L.SIZE_MAX + 100, L.SIZE_MAX],
    ["9999 clamps to SIZE_MAX", 9999, L.SIZE_MAX],
    ["500 is inside the range", 500, 500],
    // SIZE_STEP=10 の丸め
    ["155 rounds up to 160", 155, 160],
    ["154 rounds down to 150", 154, 150],
    ["225 rounds up to 230", 225, 230],
    ["NaN falls back to SIZE_DEFAULT", NaN, L.SIZE_DEFAULT],
    ["undefined falls back to SIZE_DEFAULT", undefined, L.SIZE_DEFAULT],
    ["a string falls back to SIZE_DEFAULT", "abc", L.SIZE_DEFAULT],
    ["null falls back to SIZE_DEFAULT", null, L.SIZE_DEFAULT],
  ]) {
    it(name, () => {
      assert.equal(L.clampSize(input), expected);
    });
  }
});

describe("Loupe.computeLensPosition", () => {
  it("puts the cursor at the centre of the lens", () => {
    assert.deepStrictEqual({ ...G.Loupe.computeLensPosition(500, 300, 200) }, { left: 400, top: 200 });
  });

  it("lets the lens stick out of the screen at the origin", () => {
    assert.deepStrictEqual({ ...G.Loupe.computeLensPosition(0, 0, 220) }, { left: -110, top: -110 });
  });
});

describe("Loupe.computeBackgroundPosition", () => {
  // bgX = lensRadius - mouseX * zoom
  it("zoom 2.5 at (100, 100) with radius 110", () => {
    assert.deepStrictEqual({ ...G.Loupe.computeBackgroundPosition(100, 100, 2.5, 110) }, { bgX: -140, bgY: -140 });
  });

  it("zoom 1.5 at (400, 300) with radius 110", () => {
    assert.deepStrictEqual({ ...G.Loupe.computeBackgroundPosition(400, 300, 1.5, 110) }, { bgX: -490, bgY: -340 });
  });
});

describe("StorageKeys.LOUPE_*", () => {
  for (const [name, value] of [["LOUPE_ENABLED", "loupeEnabled"], ["LOUPE_ZOOM", "loupeZoom"], ["LOUPE_SIZE", "loupeSize"]]) {
    it(`${name} is ${value}`, () => {
      assert.equal(K[name], value);
    });
  }
});

// ---------- SearchFixer ----------

describe("SearchFixer.clampGridItems", () => {
  for (const [input, expected] of [[0, 0], [4, 4], [5, 5], [6, 6], [3, 0], [7, 0], [NaN, 0], ["4", 4], [null, 0]]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.SearchFixer.clampGridItems(input), expected);
    });
  }
});

describe("SearchFixer.mergeFeatures", () => {
  const defaults = G.SearchFixer.mergeFeatures(undefined);

  for (const [name, input] of [["null", null], ["a string", "invalid"]]) {
    it(`${name} equals undefined`, () => {
      assert.deepStrictEqual(G.SearchFixer.mergeFeatures(input), defaults);
    });
  }

  it("undefined has every feature key", () => {
    assert.deepStrictEqual(G.SearchFixer.FEATURES.filter((feature) => !(feature.key in defaults)).map((feature) => feature.key), []);
  });

  it("a partial object keeps the given key and fills every other key with false", () => {
    assert.deepStrictEqual(
      { ...G.SearchFixer.mergeFeatures({ removeShortsShelf: true }) },
      { ...Object.fromEntries(G.SearchFixer.FEATURES.map((feature) => [feature.key, false])), removeShortsShelf: true },
    );
  });
});

describe("SearchFixer.CATEGORIES", () => {
  it("has the five categories in order", () => {
    assert.deepStrictEqual(G.SearchFixer.CATEGORIES.map((category) => category.id), ["menu_ui", "video_filter", "watch_page", "search_only", "integration"]);
  });
});

describe("SearchFixer.FEATURES categories", () => {
  const categoryOf = (key) => G.SearchFixer.FEATURES.find((feature) => feature.key === key)?.category;
  const categoriesOf = (keys) => Object.fromEntries(keys.map((key) => [key, categoryOf(key)]));
  const allIn = (keys, category) => Object.fromEntries(keys.map((key) => [key, category]));

  for (const [name, category, keys] of [
    ["the video filters", "video_filter", ["playlist", "mix", "shortsBtn", "live", "membersOnly", "watched", "removeShortsShelf", "removeFeedSections", "channelBlocklist", "ngWords"]],
    ["the search-result-only features", "search_only", ["shelf", "cardList", "course", "channel", "reel", "secondary", "chapter", "verified", "artist", "demoteUnmatched", "highlightThumb", "searchGrid", "removeShortsChip"]],
    ["the watch page features", "watch_page", ["hideComments", "hideLiveChat", "redirectShortsUrl", "playlistReverse", "gameCrop", "broadcastClock"]],
    ["removeShortsSidebar", "menu_ui", ["removeShortsSidebar"]],
  ]) {
    it(`${name} are in ${category}`, () => {
      assert.deepStrictEqual(categoriesOf(keys), allIn(keys, category));
    });
  }

  // 配信時刻オーバーレイ（broadcastClock）は YouTube 機能拡張の watch_page サブ機能で、既定はオプトイン OFF。
  it("broadcastClock is off by default", () => {
    assert.equal(G.SearchFixer.mergeFeatures({}).broadcastClock, false);
  });

  it("broadcastClock can be turned on", () => {
    assert.equal(G.SearchFixer.mergeFeatures({ broadcastClock: true }).broadcastClock, true);
  });
});

describe("SearchFixer NG words", () => {
  const { normalizeNgWords, compileNgWords, matchesNgWords } = G.SearchFixer;
  const matches = (lines, text) => matchesNgWords(compileNgWords(lines), text);

  it("matches full-width and case variants", () => {
    assert.equal(matches(["apex"], "ＡＰＥＸ ランク配信"), true);
    assert.equal(matches(["ＶＡＬＯＲＡＮＴ"], "valorant highlights"), true);
    assert.equal(matches(["/apex/"], "ＡＰＥＸ"), true);
    assert.equal(matches(["splatoon"], "Minecraft"), false);
  });

  it("allows only the i, m, s and u flags and reports raw line numbers", () => {
    const result = compileNgWords(["/a/imsu", "", "/a/g", "/a/y", "/(/", "/(a+)+/", "/a/ii"]);
    assert.equal(result.regex.length, 1);
    assert.deepStrictEqual(result.errors, [
      { line: 3, reason: "invalid" }, { line: 4, reason: "invalid" }, { line: 5, reason: "invalid" },
      { line: 6, reason: "unsafe" }, { line: 7, reason: "invalid" },
    ]);
  });

  it("rejects the typical catastrophic forms and backreferences", () => {
    for (const line of ["/(a+)+/", "/(.*)*/", "/(a|a)*/", "/((a+))+/", "/(a+){2,}/", "/(a)\\1/", "/(?<x>a)\\k<x>/",
      "/(a+){10}b/", "/((a*)b){2}/", "/.*a.*b.+c.*/"]) {
      assert.deepStrictEqual(compileNgWords([line]).errors, [{ line: 1, reason: "unsafe" }], line);
    }
  });

  it("accepts ordinary patterns", () => {
    const lines = ["/(apex|valorant)/", "/スプラ(トゥーン)?/", "/(?:ver\\.)?\\d+/", "/(apex|valorant)?/", "/(\\d{3})+/", "/[(a+)]+/", "/\\(a+\\)+/", "/a\\\\1/",
      "/apex.*ranked.*/", "/(?:ver\\.)?\\d{2}/", "/(apex|valorant){2}/", "/.*a.*b.*\\.*[.*]/"];
    const result = compileNgWords(lines);
    assert.deepStrictEqual(result.errors, []);
    assert.equal(result.regex.length, lines.length);
  });

  it("trims, drops invalid entries and duplicates, and caps lines and line length", () => {
    assert.deepStrictEqual(normalizeNgWords([" apex ", "", 1, "apex", "x".repeat(201), "APEX"]), ["apex", "APEX"]);
    assert.deepStrictEqual(normalizeNgWords("apex"), []);
    assert.equal(normalizeNgWords(Array.from({ length: 301 }, (_, i) => `${i}`)).length, 300);
  });

  it("caps the JSON byte size and is idempotent", () => {
    const once = normalizeNgWords(Array.from({ length: 300 }, (_, i) => `ゲーム実況${i}`));
    const bytes = Buffer.byteLength(JSON.stringify(once));
    assert.equal(bytes <= 6000 && bytes > 5970, true, String(bytes));
    assert.deepStrictEqual(normalizeNgWords(once), once);
  });

  it("counts <, U+2028 and U+2029 as six bytes like storage.sync", () => {
    for (const char of ["<", String.fromCodePoint(0x2028), String.fromCodePoint(0x2029)]) {
      // 1 行 = 引用符 2 + 数字 2 + 6 バイト × 100 とカンマ。9 行で 5450、10 行目で 6000 を超える。
      const lines = Array.from({ length: 20 }, (_, i) => `${10 + i}${char.repeat(100)}z`);
      assert.equal(normalizeNgWords(lines).length, 9, char.codePointAt(0).toString(16));
    }
  });
});

describe("SearchFixer.parseSubscribedChannelKeys", () => {
  const { parseSubscribedChannelKeys } = G.SearchFixer;
  const channel = (channelId, url, subscribed = true) => ({
    channelRenderer: {
      channelId,
      navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } } },
      subscribeButton: { subscribeButtonRenderer: { subscribed } },
    },
  });
  const feed = (items, extra = [], tabIdentifier = "FEchannels") => ({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{
          tabRenderer: {
            tabIdentifier,
            content: {
              sectionListRenderer: {
                contents: [
                  { itemSectionRenderer: { contents: [{ shelfRenderer: { content: { expandedShelfContentsRenderer: { items } } } }] } },
                  ...extra,
                ],
              },
            },
          },
        }],
      },
    },
  });

  it("keeps only subscribed channels with decoded lower-case handles", () => {
    const result = parseSubscribedChannelKeys(feed([
      channel("UCaaaaaaaaaaaa", "/@FooBar"),
      channel("UCbbbbbbbbbbbb", "/@%E3%81%82%E3%81%84ABC"),
      channel("UCpurchased000", "/@purchased", false),
    ]));
    assert.deepStrictEqual(result.keys.sort(), ["@foobar", "@あいabc", "UCaaaaaaaaaaaa", "UCbbbbbbbbbbbb"].sort());
    assert.equal(result.complete, true);
  });

  it("is incomplete when the list has a continuation", () => {
    const result = parseSubscribedChannelKeys(feed([channel("UCaaaaaaaaaaaa", "/@a")], [{ continuationItemRenderer: {} }]));
    assert.equal(result.complete, false);
  });

  it("is incomplete when no handle can be read", () => {
    // ホームのカードは /@handle リンクなので、channelId だけでは全部が未登録に見える
    const result = parseSubscribedChannelKeys(feed([channel("UCaaaaaaaaaaaa", "/channel/UCaaaaaaaaaaaa")]));
    assert.equal(result.complete, false);
  });

  it("is incomplete for broken, foreign or empty data", () => {
    const broken = [
      null, undefined, "x", {}, { contents: null },
      feed([channel("UCaaaaaaaaaaaa", "/@a")], [], "FEwhat_to_watch"),
      feed([]),
      feed([null, { channelRenderer: {} }, channel(1, 2)]),
    ];
    for (const data of broken) {
      assert.deepStrictEqual(parseSubscribedChannelKeys(data), { keys: [], complete: false });
    }
  });
});

describe("SearchFixer.extractYouTubeAccountKey", () => {
  const { extractYouTubeAccountKey } = G.SearchFixer;

  const config = (fields) => `ytcfg.set(${JSON.stringify({ LOGGED_IN: true, SESSION_INDEX: "0", DATASYNC_ID: "111111111||", ...fields })});`;

  it("distinguishes accounts without keeping the raw ids", () => {
    const base = extractYouTubeAccountKey(config());
    assert.equal(extractYouTubeAccountKey(config()), base);
    // 同じセッション番号でも、ログインし直した別アカウントは別の値にする
    for (const other of [{ DATASYNC_ID: "222222222||" }, { SESSION_INDEX: "1" }, { DELEGATED_SESSION_ID: "abc" }]) {
      assert.notEqual(extractYouTubeAccountKey(config(other)), base);
    }
    assert.ok(base && !base.includes("111111111"));
  });

  it("is empty when signed out or the account cannot be told apart", () => {
    assert.equal(extractYouTubeAccountKey(config({ LOGGED_IN: false })), "");
    assert.equal(extractYouTubeAccountKey('{"SESSION_INDEX":"0","DATASYNC_ID":"111||"}'), "");
    assert.equal(extractYouTubeAccountKey('{"LOGGED_IN":true,"SESSION_INDEX":"0"}'), "");
    assert.equal(extractYouTubeAccountKey(null), "");
  });
});

describe("YouTubeShorts selectors", () => {
  const Y = G.YouTubeShorts;

  it("the old SELECTORS_REMOVE is gone", () => {
    assert.equal(Y.SELECTORS_REMOVE, undefined);
  });

  it("SELECTORS_SHELF", () => {
    assert.deepStrictEqual([...Y.SELECTORS_SHELF], [
      "ytd-reel-shelf-renderer", "ytd-rich-shelf-renderer[is-shorts]", "ytm-reel-shelf-renderer", "ytm-rich-section-renderer",
    ]);
  });

  it("SELECTORS_CHIP", () => {
    assert.deepStrictEqual([...Y.SELECTORS_CHIP], ["yt-chip-cloud-chip-renderer:has(#text)"]);
  });

  it("SELECTORS_SIDEBAR", () => {
    assert.deepStrictEqual([...Y.SELECTORS_SIDEBAR], [
      'ytd-guide-entry-renderer:has(a[title="ショート"])', 'ytd-guide-entry-renderer:has(a[title="Shorts"])',
      'ytd-mini-guide-entry-renderer:has(a[title="ショート"])', 'ytd-mini-guide-entry-renderer:has(a[title="Shorts"])',
    ]);
  });
});

// ---------- ColorPicker ----------

describe("ColorPicker.isValidFormat", () => {
  for (const [input, expected] of [["hex", true], ["rgb", true], ["hsl", true], ["xyz", false], [undefined, false]]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.ColorPicker.isValidFormat(input), expected);
    });
  }
});

describe("ColorPicker.normalizeFormat", () => {
  it("a valid format is kept", () => {
    assert.equal(G.ColorPicker.normalizeFormat("hex"), "hex");
  });

  it("an invalid format becomes DEFAULT_FORMAT", () => {
    assert.equal(G.ColorPicker.normalizeFormat("invalid"), G.ColorPicker.DEFAULT_FORMAT);
  });
});

describe("ColorPicker.normalizeHex", () => {
  for (const [input, expected] of [
    ["#C0605A", "#c0605a"], ["c0605a", "#c0605a"], ["  #abc  ", "#aabbcc"], ["abc", "#aabbcc"],
    ["#12345", null], ["#gggggg", null], ["", null], [null, null],
  ]) {
    it(`${show(input)}`, () => {
      assert.equal(G.ColorPicker.normalizeHex(input), expected);
    });
  }
});

describe("ColorPicker.rgbToHex", () => {
  for (const [name, rgb, expected] of [
    ["an ordinary colour", { r: 192, g: 96, b: 90 }, "#c0605a"],
    ["black", { r: 0, g: 0, b: 0 }, "#000000"],
    ["out-of-range values are clamped", { r: 300, g: -20, b: 255 }, "#ff00ff"],
  ]) {
    it(name, () => {
      assert.equal(G.ColorPicker.rgbToHex(rgb), expected);
    });
  }
});

describe("ColorPicker.hexToPaletteHsv", () => {
  const previous = { h: 213, s: 45, v: 55 };

  for (const [name, hex, prev, expected] of [
    // 黒は色相・彩度が定まらないので両方引き継ぐ（黒→色相スライダー操作で元の色味に戻れる）
    ["black keeps the previous hue and saturation", "#000000", previous, { h: 213, s: 45, v: 0 }],
    // 白・グレーは色相のみ引き継ぎ、明度は実測値を使う
    ["white keeps the previous hue", "#ffffff", previous, { h: 213, s: 0, v: 100 }],
    ["grey keeps the previous hue", "#808080", previous, { h: 213, s: 0, v: 50 }],
    ["a chromatic colour uses the measured values", "#ff0000", previous, { h: 0, s: 100, v: 100 }],
    ["black without a previous colour", "#000000", null, { h: 0, s: 0, v: 0 }],
    ["an invalid hex", "zzz", previous, { h: 0, s: 0, v: 0 }],
  ]) {
    it(name, () => {
      assert.deepStrictEqual({ ...G.ColorPicker.hexToPaletteHsv(hex, prev) }, expected);
    });
  }
});

// ---------- PopupTabs ----------

describe("PopupTabs", () => {
  it("has 10 tabs (the single source for the documents)", () => {
    assert.equal(G.PopupTabs.ALL.length, 10);
  });

  it("lists the sites first, then the tools, then the settings", () => {
    assert.deepStrictEqual([...G.PopupTabs.ALL], ["youtube", "x", "instagram", "tiktok", "wikipedia", "amazon", "tune", "picker", "memo", "settings"]);
  });

  it("every listed tab is valid", () => {
    assert.deepStrictEqual(G.PopupTabs.ALL.filter((id) => !G.PopupTabs.isValid(id)), []);
  });

  for (const input of ["assist", "xyz", undefined]) {
    it(`isValid rejects ${show(input)}`, () => {
      assert.equal(G.PopupTabs.isValid(input), false);
    });
  }

  it("normalize keeps a valid id", () => {
    assert.equal(G.PopupTabs.normalize("youtube"), "youtube");
  });

  for (const input of ["invalid", undefined]) {
    it(`normalize turns ${show(input)} into TUNE`, () => {
      assert.equal(G.PopupTabs.normalize(input), G.PopupTabs.TUNE);
    });
  }

  it("migrate turns the old assist into TUNE", () => {
    assert.equal(G.PopupTabs.migrate("assist"), G.PopupTabs.TUNE);
  });

  it("migrate keeps a valid id", () => {
    assert.equal(G.PopupTabs.migrate("picker"), "picker");
  });

  for (const input of ["invalid", undefined]) {
    it(`migrate turns ${show(input)} into TUNE`, () => {
      assert.equal(G.PopupTabs.migrate(input), G.PopupTabs.TUNE);
    });
  }

  it("StorageKeys.POPUP_LAST_SUBTAB is popupLastSubTab", () => {
    assert.equal(K.POPUP_LAST_SUBTAB, "popupLastSubTab");
  });
});

// ---------- 再評価ガード ----------

describe("globalThis public names", () => {
  const required = [
    "SettingsSchema", "Actions", "ExtensionPaths", "SenderCheck", "Offscreen", "StorageKeys", "Localizer", "YouTubeShorts",
    "SearchFixer", "AmazonDeliveryTotal", "AmazonRankingJump", "AmazonMerchantInfo", "InstagramCleaner", "TikTokCleaner", "XCleaner",
    "WikipediaReader", "ImageDownloader", "VolumeBooster", "VideoGamma", "VideoFill", "VideoRotate", "Loupe", "BroadcastClock", "NotebookLm",
    "ColorPicker", "PopupTabs",
  ];

  it("lists 26 names (the single source for the documents)", () => {
    assert.equal(required.length, 26);
  });

  it("exposes every name as an object", () => {
    assert.deepStrictEqual(required.filter((name) => !G[name] || typeof G[name] !== "object"), []);
  });
});

describe("SenderCheck.isFromOffscreen", () => {
  const sender = { id: "extension-id", url: "chrome-extension://extension-id/src/offscreen/offscreen.html" };
  let previousChrome;

  beforeEach(() => {
    previousChrome = globalThis.chrome;
    globalThis.chrome = { runtime: { id: "extension-id", getURL: (file) => `chrome-extension://extension-id/${file}` } };
  });

  afterEach(() => {
    globalThis.chrome = previousChrome;
  });

  it("ExtensionPaths.OFFSCREEN is the offscreen page", () => {
    assert.equal(G.ExtensionPaths.OFFSCREEN, "src/offscreen/offscreen.html");
  });

  it("Offscreen.ACTION_VOLUME_STREAM_ENDED is volumeStreamEnded", () => {
    assert.equal(G.Offscreen.ACTION_VOLUME_STREAM_ENDED, "volumeStreamEnded");
  });

  for (const [name, input, expected] of [
    ["the offscreen page of this extension", sender, true],
    ["another extension id", { ...sender, id: "other" }, false],
    ["a sender with a tab", { ...sender, tab: { id: 1 } }, false],
    ["another page of this extension", { ...sender, url: "chrome-extension://extension-id/src/popup/popup.html" }, false],
  ]) {
    it(name, () => {
      assert.equal(G.SenderCheck.isFromOffscreen(input), expected);
    });
  }
});

// ---------- ImageDownloader ----------

// X・Instagram・TikTok の imageDownload 既定値と mergeFeatures は actions-normalizers.test.js が全体比較で見る。
// X ホストの検出は actions-image-downloader.test.js の ImageDownloader.detectHost が見る。

describe("ImageDownloader.buildFilename", () => {
  for (const [host, mime, expected] of [
    ["x", "image/png", /^x_\d{8}_\d{6}\.png$/],
    ["instagram", "image/jpeg", /^instagram_\d{8}_\d{6}\.jpg$/],
    ["instagram", "image/png", /^instagram_\d{8}_\d{6}\.png$/],
    ["tiktok", "image/webp", /^tiktok_\d{8}_\d{6}\.webp$/],
    // 不明な MIME は jpg
    ["instagram", "application/octet-stream", /^instagram_\d{8}_\d{6}\.jpg$/],
    ["instagram", "", /^instagram_\d{8}_\d{6}\.jpg$/],
    ["instagram", undefined, /^instagram_\d{8}_\d{6}\.jpg$/],
    // 不正な host は image
    ["evil_site", "image/jpeg", /^image_\d{8}_\d{6}\.jpg$/],
    [null, "image/jpeg", /^image_\d{8}_\d{6}\.jpg$/],
  ]) {
    it(`${show(host)} and ${show(mime)}`, () => {
      assert.match(G.ImageDownloader.buildFilename(host, mime), expected);
    });
  }
});

describe("ImageDownloader constants", () => {
  const D = G.ImageDownloader;

  it("HOSTS", () => {
    assert.deepStrictEqual({ ...D.HOSTS }, { INSTAGRAM: "instagram", TIKTOK: "tiktok", X: "x" });
  });

  it("MIN_SIZE_PX is 200", () => {
    assert.equal(D.MIN_SIZE_PX, 200);
  });

  for (const [name, value] of [
    ["BUTTON_CLASS", "__cpa-img-dl-button"], ["HOST_CLASS", "__cpa-img-dl-host"], ["HOST_POSITIONED_CLASS", "__cpa-img-dl-host-positioned"],
    ["BUSY_CLASS", "__cpa-img-dl-busy"], ["SCANNED_SRC_DATASET_KEY", "cpaImgDlSrc"],
  ]) {
    it(`${name} is ${value}`, () => {
      assert.equal(D[name], value);
    });
  }

  // dataset key と attribute selector の整合性: cpaImgDlSrc → data-cpa-img-dl-src
  it("SCANNED_SRC_ATTR_SELECTOR matches the kebab-case of the dataset key", () => {
    assert.equal(D.SCANNED_SRC_ATTR_SELECTOR, "img[data-cpa-img-dl-src]");
  });

  it("ALLOWED_HOSTS", () => {
    assert.deepStrictEqual(Object.fromEntries(Object.entries(D.ALLOWED_HOSTS).map(([host, list]) => [host, list.map(String)])), {
      x: ["pbs.twimg.com"],
      instagram: [
        "/^scontent(-[a-z0-9]+)?(-[a-z0-9]+)?\\.cdninstagram\\.com$/", "/^scontent-[a-z0-9-]+\\.cdninstagram\\.com$/",
        "/^scontent\\.[a-z]+\\d+-\\d+\\.fna\\.fbcdn\\.net$/", "/^scontent-[a-z0-9-]+\\.fna\\.fbcdn\\.net$/", "/^scontent-[a-z0-9-]+\\.fbcdn\\.net$/",
      ],
      tiktok: [
        "/^p\\d*-sign[a-z0-9-]*\\.tiktokcdn(-us)?\\.com$/", "/^p\\d*-pu[a-z0-9-]*\\.tiktokcdn(-us)?\\.com$/", "/^p\\d+(-[a-z0-9-]+)?\\.tiktokcdn(-us)?\\.com$/",
      ],
    });
  });
});

describe("SearchFixer.DEFAULT_FEATURES imageDownload", () => {
  it("SearchFixer has no imageDownload (YouTube is retired)", () => {
    assert.equal(G.SearchFixer.DEFAULT_FEATURES.imageDownload, undefined);
  });
});

// ---------- 機能件数・ストア画像 ----------

// 件数を増減した場合はこことドキュメントを同時更新する。
describe("FEATURES counts (drift against the documents)", () => {
  for (const [name, count] of [["SearchFixer", 42],["InstagramCleaner", 12], ["TikTokCleaner", 3], ["XCleaner", 10]]) {
    it(`${name} has ${count}`, () => {
      assert.equal(G[name].FEATURES.length, count);
    });
  }
});

describe("webstore/store-assets.json", () => {
  const cfg = JSON.parse(read("webstore/store-assets.json"));
  const variants = (value) => (typeof value === "string" ? [value] : Object.values(value));
  const hero = cfg.slides.find((slide) => slide.layout === "hero");
  const youtube = cfg.slides.find((slide) => slide.capture === "popup-youtube");
  const picker = cfg.slides.find((slide) => slide.capture === "popup-picker");
  // 全言語の文言が同じ件数を示す（訳し漏れ・件数だけの更新漏れを検知）
  const missing = (texts, count) => texts.filter((text) => !text.includes(String(count)));

  it("the hero chip says 14 features in every language", () => {
    assert.deepStrictEqual(missing(variants(hero.chips[0]), 14), []);
  });

  it("the YouTube slide says the SearchFixer feature count in every language", () => {
    assert.deepStrictEqual(missing(variants(youtube.body), G.SearchFixer.FEATURES.length), []);
  });

  it("the picker slide says the colour history limit in every language", () => {
    assert.deepStrictEqual(missing(variants(picker.body), G.ColorPicker.HISTORY_LIMIT), []);
  });

  it("the tile tagline says 14 features", () => {
    assert.deepStrictEqual(missing([cfg.tiles.tagline], 14), []);
  });

  it("the hero text has 9 languages", () => {
    assert.equal(Object.keys(hero.chips[0]).length, 9);
  });
});

// ---------- InstagramCleaner ----------

describe("InstagramCleaner video controls", () => {
  const I = G.InstagramCleaner;

  it("is off by default", () => {
    assert.equal(I.DEFAULT_FEATURES.videoControls, false);
  });

  for (const [key, code, expected] of [[" ", "", true], ["Spacebar", "", true], ["x", "Space", true], ["Enter", "Enter", false]]) {
    it(`isSpaceKey(${show(key)}, ${show(code)}) is ${expected}`, () => {
      assert.equal(I.isSpaceKey(key, code), expected);
    });
  }

  for (const [seconds, expected] of [[0, "0:00"], [65.9, "1:05"], [3661, "1:01:01"], [Number.NaN, "0:00"]]) {
    it(`formatVideoTime(${seconds}) is ${expected}`, () => {
      assert.equal(I.formatVideoTime(seconds), expected);
    });
  }
});

describe("InstagramCleaner.selectVideoCandidate", () => {
  const select = G.InstagramCleaner.selectVideoCandidate;
  const hiddenPlaying = { id: "hidden", visibleArea: 0, playing: true };
  const feed = { id: "feed", visibleArea: 500, playing: false };
  const modal = { id: "modal", visibleArea: 300, playing: false, dialog: true };
  const playing = { id: "playing", visibleArea: 100, playing: true };
  const modalPlaying = { id: "modal-playing", visibleArea: 100, playing: true, dialog: true };
  const recent = { id: "recent", visibleArea: 80, recent: true };

  it("prefers the modal to the feed behind it", () => {
    assert.equal(select([hiddenPlaying, feed, modal]), modal);
  });

  it("does not pick a playing video behind an open modal", () => {
    assert.equal(select([feed, modal, playing]), modal);
  });

  it("prefers a playing video inside the modal", () => {
    assert.equal(select([feed, modal, modalPlaying]), modalPlaying);
  });

  it("prefers a playing video without a modal", () => {
    assert.equal(select([feed, playing, recent]), playing);
  });

  it("keeps the last video after a pause", () => {
    assert.equal(select([feed, recent]), recent);
  });

  it("does nothing when no video is visible", () => {
    assert.equal(select([hiddenPlaying]), null);
  });

  it("ignores a video with only a sliver visible", () => {
    const sliver = { id: "sliver", visibleArea: 10, visibleRatio: 0.02, playing: false };
    assert.equal(select([sliver]), null);
  });

  it("accepts a video that is half visible", () => {
    const half = { id: "half", visibleArea: 50, visibleRatio: 0.5, playing: false };
    assert.equal(select([half]), half);
  });

  it("keeps a playing video that is barely visible", () => {
    const partial = { id: "partial", visibleArea: 10, visibleRatio: 0.02, playing: true };
    assert.equal(select([partial]), partial);
  });

  it("keeps the last operated video that is barely visible", () => {
    const partial = { id: "partial", visibleArea: 10, visibleRatio: 0.02, recent: true };
    assert.equal(select([partial]), partial);
  });

  it("prefers the mostly visible video to a sliver of a larger one", () => {
    const sliver = { id: "sliver", visibleArea: 900, visibleRatio: 0.1 };
    const main = { id: "main", visibleArea: 400, visibleRatio: 0.9 };
    assert.equal(select([sliver, main]), main);
  });
});

describe("InstagramCleaner.shouldHandleSpace", () => {
  const should = G.InstagramCleaner.shouldHandleSpace;
  for (const [name, input, expected] of [
    ["a plain target", {}, true],
    ["inside the control even when editable", { insideControl: true, editable: true, interactive: true }, true],
    ["an editable target", { editable: true }, false],
    ["an interactive target", { interactive: true }, false],
    ["an interactive player surface", { interactive: true, playerSurface: true }, true],
    ["an editable player surface", { editable: true, interactive: true, playerSurface: true }, false],
  ]) {
    it(`${name} is ${expected}`, () => {
      assert.equal(should(input), expected);
    });
  }
});

// ---------- NotebookLm ----------

describe("NotebookLm protocol constants (drift against Google)", () => {
  for (const [name, value] of [
    ["ORIGIN", "https://notebooklm.google.com"],
    ["BATCH_PATH", "/_/LabsTailwindUi/data/batchexecute"],
    ["RPC_CREATE_NOTEBOOK", "CCqFvf"],
    ["RPC_ADD_SOURCES", "izAoDd"],
    ["RPC_LIST_NOTEBOOKS", "wXbhsf"],
    ["RPC_SOURCE_LIMIT", "ozz5Z"],
    // アカウント選択 UI をメールアドレス表示にするための WIZ キー（取れなくなったら番号表示に退避）
    ["ACCOUNT_EMAIL_KEY", "oPEP7c"],
  ]) {
    it(`${name} is ${value}`, () => {
      assert.equal(G.NotebookLm[name], value);
    });
  }
});

describe("NotebookLm.normalizeAccountIndex", () => {
  const MAX = G.NotebookLm.MAX_ACCOUNT_INDEX;
  for (const [input, expected] of [
    [0, 0], [1, 1], [MAX, MAX], [MAX + 1, 0], [-1, 0], [1.5, 0],
    ["2", 2], // select の value は文字列で来る
    ["abc", 0], [null, 0], [undefined, 0],
  ]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.NotebookLm.normalizeAccountIndex(input), expected);
    });
  }
});

describe("NotebookLm.buildRequestOptions", () => {
  it("has the fixed shape", () => {
    assert.deepStrictEqual([...G.NotebookLm.buildRequestOptions()], [2, null, null, [1, null, null, null, null, null, null, null, null, null, [1]]]);
  });

  it("returns a new array on every call", () => {
    G.NotebookLm.buildRequestOptions()[0] = 99;
    assert.equal(G.NotebookLm.buildRequestOptions()[0], 2);
  });
});

describe("NotebookLm.isYouTubeUrl", () => {
  for (const [input, expected] of [
    ["https://www.youtube.com/watch?v=a", true], ["https://m.youtube.com/watch?v=a", true], ["https://youtu.be/a", true],
    ["https://youtube.com.evil.test/watch?v=a", false], ["https://example.com/", false], ["not a url", false], [null, false],
  ]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.NotebookLm.isYouTubeUrl(input), expected);
    });
  }
});

describe("NotebookLm.normalizeNotebookId", () => {
  for (const [input, expected] of [
    ["3f2504e0-4f89-11d3-9a0c-0305e82c3301", "3f2504e0-4f89-11d3-9a0c-0305e82c3301"],
    ["prefix-3f2504e0-4f89-11d3-9a0c-0305e82c3301", null],
    ["../notebook", null],
  ]) {
    it(`${show(input)}`, () => {
      assert.equal(G.NotebookLm.normalizeNotebookId(input), expected);
    });
  }
});

describe("NotebookLm.parseNotebookList", () => {
  const rows = [
    ["My notes", [1, 2, 3], "id-1", "📗", null, [1]],
    ["", [], "id-2", "", null, [1]],
    ["Featured", [1], "id-3", "📙", null, [3]], // 共有・お手本は除外
    ["Broken", [1], 123, "📕", null, [1]], // id が文字列でないので除外
    ["TooShort", [1], "id-5"], // 6 要素未満は除外
  ];
  const body = ")]}'\n\nX\n" + JSON.stringify([["wrb.fr", null, JSON.stringify([rows])]]);

  it("normalizes a batchexecute response and drops shared notebooks", () => {
    assert.deepStrictEqual(G.NotebookLm.parseNotebookList(body).map((item) => ({ ...item })), [
      { id: "id-1", name: "My notes", sources: 3, emoji: "📗" },
      { id: "id-2", name: "Untitled notebook", sources: 0, emoji: "📔" },
    ]);
  });

  for (const input of ["garbage", "", null]) {
    it(`${show(input)} is an empty list`, () => {
      assert.deepStrictEqual([...G.NotebookLm.parseNotebookList(input)], []);
    });
  }
});

// ---------- SettingsSchema の drift 検知 ----------

// 新機能追加時に SettingsSchema への追加忘れ / storageKey 不一致 / applyAction 不一致を CI 検知する。
// A2-001（RTX 機能完全破壊バグ）と同型の drift を再発防止するための単一情報源。
describe("SettingsSchema", () => {
  const fields = new Set(G.SettingsSchema.map((entry) => entry.field));

  it("every storageKey exists in StorageKeys", () => {
    const valid = new Set(Object.values(G.StorageKeys));
    assert.deepStrictEqual(G.SettingsSchema.filter((entry) => !valid.has(entry.storageKey)).map((entry) => entry.field), []);
  });

  it("every applyAction exists in Actions", () => {
    const valid = new Set(Object.values(G.Actions));
    assert.deepStrictEqual(G.SettingsSchema.filter((entry) => !valid.has(entry.applyAction)).map((entry) => entry.field), []);
  });

  for (const field of [
    "searchFixerEnabled", "amazonDeliveryTotalEnabled", "amazonRankingJumpEnabled", "amazonMerchantInfoEnabled",
    "instagramCleanerEnabled", "tiktokCleanerEnabled", "videoGammaEnabled", "videoFillEnabled", "videoCropEnabled", "videoToolsEnabled", "loupeEnabled",
  ]) {
    it(`has ${field}`, () => {
      assert.equal(fields.has(field), true);
    });
  }

  // セッション維持と RTX 動画強化は v1.0.x で完全撤去されたため、SettingsSchema からも除去済み。
  for (const field of ["keepAliveEnabled", "keepAliveIntervalMs", "keepAliveHttpPingEnabled", "rtxEnhancerEnabled"]) {
    it(`no longer has ${field}`, () => {
      assert.equal(fields.has(field), false);
    });
  }
});

// Amazon ランキング移動ボタンの storage key / action の drift 検知（機能死活の単一情報源）。
describe("Amazon ranking jump keys", () => {
  it("StorageKeys.AMAZON_RANKING_JUMP_ENABLED is amazonRankingJumpEnabled", () => {
    assert.equal(K.AMAZON_RANKING_JUMP_ENABLED, "amazonRankingJumpEnabled");
  });

  it("Actions.APPLY_AMAZON_RANKING_JUMP_CS is applyAmazonRankingJumpCS", () => {
    assert.equal(G.Actions.APPLY_AMAZON_RANKING_JUMP_CS, "applyAmazonRankingJumpCS");
  });
});

// ---------- background.js / popup.js が SettingsSchema 駆動であることの契約（ソース文字列の検査） ----------
// 旧実装は手書き列挙で同じキー集合を 4 箇所同期する必要があり、drift = 永久 OFF バグの温床だった。
// 判定: 残す。関数を取り出して走らせるには background.js 全体の評価が要り、ソースの形でしか見られない。

describe("background.js is driven by SettingsSchema (B2-I003/D-003)", () => {
  const source = read("src/background/background.js");

  it("APPLY_SETTINGS_KEYS is derived from SettingsSchema", () => {
    assert.match(source.match(/const APPLY_SETTINGS_KEYS\s*=\s*([^;]+);/)?.[1] ?? "", /SettingsSchema/);
  });

  it("toStorageRecord is derived from SettingsSchema", () => {
    assert.match(source.match(/function toStorageRecord\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "", /SettingsSchema/);
  });
});

// popup の master トグルの初期化 get に SettingsSchema の全 storageKey が入っていること。
// 経路 D（popup stored リスト欠落）は v1.0.29 で RTX_ENHANCER_ENABLED の追加忘れにより永久 OFF 化した実例がある。
describe("popup.js storage.local.get list (F-OPS-2)", () => {
  const source = read("src/popup/popup.js");
  const countOf = (body) => (body.match(/StorageKeys\./g) || []).length;
  // 複数ある get のうち、キー数が最大（10 以上）のものが master トグルの初期化を担う。
  const mainGet = [...source.matchAll(/chrome\.storage\.local\.get\(\s*\[([\s\S]*?)\]/g)]
    .map((match) => match[1]).filter((body) => countOf(body) >= 10).sort((a, b) => countOf(b) - countOf(a))[0] ?? "";
  const referenced = new Set([...mainGet.matchAll(/StorageKeys\.([A-Z_][A-Z0-9_]*)/g)].map((match) => match[1]));
  const nameOf = new Map(Object.entries(G.StorageKeys).map(([name, value]) => [value, name]));

  it("the main get has 10 or more keys", () => {
    assert.notEqual(mainGet, "");
  });

  it("includes every SettingsSchema storageKey", () => {
    const missing = G.SettingsSchema.filter((entry) => nameOf.has(entry.storageKey) && !referenced.has(nameOf.get(entry.storageKey)))
      .map((entry) => `StorageKeys.${nameOf.get(entry.storageKey)} (${entry.field})`);
    assert.deepStrictEqual(missing, []);
  });
});

// ---------- BroadcastClock ----------

describe("BroadcastClock.computeBroadcastEpochMs", () => {
  for (const [name, start, current, expected] of [
    ["adds 5 seconds as 5000 ms", 1000, 5, 6000],
    ["zero seconds", 1000, 0, 1000],
    ["a negative time counts as 0", 1000, -3, 1000],
    ["a non-finite time counts as 0", 1000, NaN, 1000],
    ["a non-finite start is null", NaN, 5, null],
    ["an undefined start is null", undefined, 5, null],
  ]) {
    it(name, () => {
      assert.equal(G.BroadcastClock.computeBroadcastEpochMs(start, current), expected);
    });
  }
});

// ---------- Amazon ----------

describe("AmazonRankingJump.isSubcategoryHref", () => {
  for (const [name, href, expected] of [
    ["an absolute sub-category link with a node id", "https://www.amazon.co.jp/gp/bestsellers/electronics/19349884051/ref=pd_zg_hrsr_electronics", true],
    ["a relative sub-category link", "/gp/bestsellers/electronics/19349884051/", true],
    // 広いカテゴリの「○○の売れ筋ランキングを見る」リンク（ノード id なし）
    ["a broad category link without a node id", "https://www.amazon.co.jp/gp/bestsellers/electronics/ref=pd_zg_ts_electronics", false],
    ["the bestseller top with only the category slug", "/gp/bestsellers/electronics", false],
    ["an empty string", "", false],
    ["null", null, false],
  ]) {
    it(name, () => {
      assert.equal(G.AmazonRankingJump.isSubcategoryHref(href), expected);
    });
  }
});

describe("AmazonRankingJump.selectTargetHref", () => {
  const broad = "/gp/bestsellers/electronics/ref=pd_zg_ts_electronics";
  const sub1 = "/gp/bestsellers/electronics/19349884051/ref=pd_zg_hrsr";
  const sub2 = "/gp/bestsellers/electronics/2151981051/ref=pd_zg_hrsr";

  for (const [name, hrefs, expected] of [
    ["the last (finest) sub-category wins", [broad, sub1, sub2], sub2],
    ["without sub-categories, the last link", [broad], broad],
    ["an empty list", [], null],
    ["a non-array", null, null],
  ]) {
    it(name, () => {
      assert.equal(G.AmazonRankingJump.selectTargetHref(hrefs), expected);
    });
  }
});

// AmazonMerchantInfo.parseIsInternal: Amazon が出す JSON フラグから boolean を抽出する。信頼できる Amazon 直販判定の最優先 source。
describe("AmazonMerchantInfo.parseIsInternal", () => {
  for (const [name, input, expected] of [
    ["a direct-sale flag", '{"isInternal":true,"merchantId":"ATVPDKIKX0DER"}', true],
    ["a marketplace flag", '{"marketplaceId":"A1VC38T7YXB528","isInternal":false,"isRobot":false,"merchantId":"AJ1V7VPA9HQOB","asin":"B0DV9BRV2P"}', false],
    ["the flag after another key", '{"a":1,"isInternal":true}', true],
    ["surrounding spaces", '  {"isInternal":false}  ', false],
    ["a string flag", '{"isInternal":"true"}', null],
    ["a number flag", '{"isInternal":1}', null],
    ["a null flag", '{"isInternal":null}', null],
    ["no flag", '{"merchantId":"ATVPDKIKX0DER"}', null],
    ["invalid JSON", "not json", null],
    ["broken JSON", "{broken", null],
    ["a script that does not start with a brace", 'var x = {"isInternal":true}', null],
    ["null", null, null],
    ["undefined", undefined, null],
    ["an empty string", "", null],
    ["a number", 123, null],
    ["an object", {}, null],
  ]) {
    it(name, () => {
      assert.equal(G.AmazonMerchantInfo.parseIsInternal(input), expected);
    });
  }
});

// isInternal フラグが取れないとき（script 欠落 / DOM 変化）の保険として使う、販売元名からの推定。
describe("AmazonMerchantInfo.isAmazonOwnedName", () => {
  for (const [input, expected] of [
    ["Amazon.co.jp", true], ["Amazon.com", true], ["Amazon", true], ["  Amazon.co.jp  ", true],
    ["HOGXIA（ホグシア）公式ストア", false], ["Logicool G 公式ストア", false], ["Anker Direct", false],
    // 偽陽性は許容範囲: 「Amazon」を含むマーケット名は true 化する（実害は色分けが緑寄りになる程度）
    ["Amazon Renewed Hub", true],
    ["", false], ["   ", false], [null, false], [undefined, false], [123, false],
  ]) {
    it(`${show(input)} is ${expected}`, () => {
      assert.equal(G.AmazonMerchantInfo.isAmazonOwnedName(input), expected);
    });
  }
});

// ---------- WikipediaReader ----------

describe("WikipediaReader features", () => {
  const spec = G.WikipediaReader;

  it("has 6 features", () => {
    assert.equal(spec.FEATURES.length, 6);
  });

  it("four features on leave hideAppearance and narrowContent off", () => {
    assert.deepStrictEqual({ ...spec.mergeFeatures({ readableLayout: true, stickyContents: true, imageViewer: true, linkPreview: true }) }, {
      readableLayout: true, stickyContents: true, imageViewer: true, linkPreview: true, hideAppearance: false, narrowContent: false,
    });
  });

  it("keeps an explicit choice and drops an unknown key", () => {
    assert.deepStrictEqual({ ...spec.mergeFeatures({ imageViewer: false, unknown: true }) }, { ...spec.DEFAULT_FEATURES, imageViewer: false });
  });
});

// normalizeAppearance は actions-normalizers.test.js に集約した。

describe("WikipediaReader.isValidAppearance", () => {
  const spec = G.WikipediaReader;
  const legacy = { theme: "dark", font: "serif", fontSize: 19, contentWidth: 973 };

  it("an old appearance is valid", () => {
    assert.equal(spec.isValidAppearance(legacy), true);
  });

  for (const lineHeight of [1.3, 1.55, 1.85, 2.4]) {
    it(`lineHeight ${lineHeight} is valid`, () => {
      assert.equal(spec.isValidAppearance({ ...legacy, lineHeight }), true);
    });
  }

  for (const lineHeight of [1.2, 2.5, 1.32, "1.85", Infinity]) {
    it(`lineHeight ${show(lineHeight)} is invalid`, () => {
      assert.equal(spec.isValidAppearance({ ...legacy, lineHeight }), false);
    });
  }

  for (const headingFont of ["inherit", "sans", "serif", ...spec.FONTS.map(({ key }) => key)]) {
    it(`headingFont ${headingFont} is valid`, () => {
      assert.equal(spec.isValidAppearance({ ...legacy, headingFont }), true);
    });
  }

  for (const [key, values] of Object.entries({
    linkStyle: ["underline", "color"], coverImage: ["show", "hide"], borderRadius: ["rounded", "square"], articleStyle: ["full", "pictures", "text"],
  })) {
    for (const value of values) {
      it(`${key} ${value} is valid and kept`, () => {
        assert.deepStrictEqual(
          { valid: spec.isValidAppearance({ ...legacy, [key]: value }), kept: spec.normalizeAppearance({ ...legacy, [key]: value })[key] },
          { valid: true, kept: value },
        );
      });
    }
  }

  for (const key of Object.keys(spec.DEFAULT_APPEARANCE)) {
    it(`${key} set to an unknown value is invalid`, () => {
      assert.equal(spec.isValidAppearance({ ...legacy, [key]: "unknown" }), false);
    });
  }

  for (const key of Object.keys(legacy)) {
    it(`an appearance without ${key} is invalid`, () => {
      const missing = { ...legacy };
      delete missing[key];
      assert.equal(spec.isValidAppearance(missing), false);
    });
  }

  for (const [name, value] of [
    ["null", null], ["an array", []], ["an empty object", {}], ["an unknown key", { ...legacy, unknown: true }],
    ["a fractional fontSize", { ...legacy, fontSize: 19.5 }], ["a too wide contentWidth", { ...legacy, contentWidth: 1201 }], ["a boolean coverImage", { ...legacy, coverImage: true }],
  ]) {
    it(`${name} is invalid`, () => {
      assert.equal(spec.isValidAppearance(value), false);
    });
  }
});

describe("WikipediaReader themes", () => {
  const spec = G.WikipediaReader;
  const AVAILABLE = ["original", "auto", "one-dark", "one-light", "dracula", "nord", "monokai", "solarized-dark", "solarized-light", "github-dark", "github-light"];

  it("THEMES is frozen", () => {
    assert.equal(Object.isFrozen(spec.THEMES), true);
  });

  it("AVAILABLE_THEMES is frozen", () => {
    assert.equal(Object.isFrozen(spec.AVAILABLE_THEMES), true);
  });

  it("AVAILABLE_THEMES lists the editor themes", () => {
    assert.deepStrictEqual([...spec.AVAILABLE_THEMES], AVAILABLE);
  });

  for (const theme of [...AVAILABLE, "sepia", "algae", "calmness", "dark", "deep-ocean", "desert", "fairy-dust", "grey", "light", "nature"]) {
    it(`THEMES accepts ${theme}`, () => {
      assert.equal(spec.THEMES.includes(theme), true);
    });
  }

  for (const theme of spec.THEMES) {
    it(`${theme} is a valid theme and is kept`, () => {
      const appearance = { ...spec.DEFAULT_APPEARANCE, theme };
      assert.deepStrictEqual({ valid: spec.isValidAppearance(appearance), kept: spec.normalizeAppearance(appearance).theme }, { valid: true, kept: theme });
    });
  }

  it("an unknown theme is invalid", () => {
    assert.equal(spec.isValidAppearance({ ...spec.DEFAULT_APPEARANCE, theme: "unknown" }), false);
  });

  it("an unknown theme becomes original", () => {
    assert.equal(spec.normalizeAppearance({ theme: "unknown" }).theme, "original");
  });
});

describe("PopupTabs.shortcutIndex / isTypingTarget", () => {
  const key = (k, extra = {}) => ({ key: k, ...extra });
  it("maps digits to the menu order and 0 to the 10th", () => {
    assert.deepEqual(["1", "5", "9", "0"].map((k) => G.PopupTabs.shortcutIndex(key(k))), [0, 4, 8, 9]);
  });
  it("ignores modifiers, composition, repeat, other keys and out-of-range digits", () => {
    const r = [key("1", { ctrlKey: true }), key("1", { altKey: true }), key("1", { metaKey: true }), key("1", { isComposing: true }),
      key("1", { repeat: true }), key("a"), key("10")].map((e) => G.PopupTabs.shortcutIndex(e));
    assert.deepEqual([...r, G.PopupTabs.shortcutIndex(key("9"), 5)], [-1, -1, -1, -1, -1, -1, -1, -1]);
  });
  it("treats text inputs, selects and contenteditable as typing targets only", () => {
    const el = (tagName, type, contentEditable) => ({ tagName, type, isContentEditable: contentEditable });
    assert.deepEqual(
      [el("INPUT", "text"), el("INPUT", "range"), el("INPUT", "color"), el("TEXTAREA"), el("SELECT"), el("DIV", undefined, true), el("INPUT", "checkbox"), el("BUTTON")].map((e) => G.PopupTabs.isTypingTarget(e)),
      [true, true, true, true, true, true, false, false],
    );
  });
});
