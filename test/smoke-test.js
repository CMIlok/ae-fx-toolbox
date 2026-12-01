/**
 * smoke-test.js —— 在没有 AE 的机器上跑一遍全部预设，检查运行时是否报错。
 * 用法：node test/smoke-test.js
 *
 * 它不验证画面效果，只验证：每个预设都能拿到参数对象、不抛异常、
 * 并且至少写入了一个真实的值或表达式。
 */

var fs = require("fs");
var path = require("path");

/* ---------------- 模拟 AE 对象模型 ---------------- */

global.PropertyType = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 2, GROUP: 3 };
global.BlendingMode = { ADD: "add", SCREEN: "screen", OVERLAY: "overlay", NORMAL: "normal" };
global.MaskMode = { ADD: "add", SUBTRACT: "subtract", INTERSECT: "intersect", NONE: "none" };
global.KeyframeEase = function (speed, influence) {
    this.speed = speed;
    this.influence = influence;
};
global.Shape = function () {
    this.closed = false;
    this.vertices = [];
    this.inTangents = [];
    this.outTangents = [];
};

var writeCount = 0;

function Prop(name, value, isGroup, children) {
    this.name = name;
    this._value = value === undefined ? 0 : value;
    this.propertyType = isGroup ? PropertyType.GROUP : PropertyType.PROPERTY;
    this._children = children || [];
    this._keys = [];
    this.expression = "";
    this._touched = false;
    var self = this;

    Object.defineProperty(this, "numProperties", {
        get: function () { return self._children.length; }
    });
    Object.defineProperty(this, "numKeys", {
        get: function () { return self._keys.length; }
    });
    Object.defineProperty(this, "value", {
        get: function () { return self._value; },
        set: function (v) { self._value = v; }
    });
}

Prop.prototype.property = function (key) {
    if (typeof key === "number") {
        var p = this._children[key - 1];
        if (!p) throw new Error("no property index " + key + " on " + this.name);
        return p;
    }
    for (var i = 0; i < this._children.length; i++) {
        if (this._children[i].name === key) return this._children[i];
    }
    // AE 里 matchName（ADBE xxx）与显示名等价，这里做同样的兼容
    if (key.indexOf("ADBE ") === 0) {
        var short = key.substring(5);
        for (var j = 0; j < this._children.length; j++) {
            if (this._children[j].name === short) return this._children[j];
        }
    }
    throw new Error("no property '" + key + "' on " + this.name);
};
Prop.prototype.setValue = function (v) { this._value = v; this._touched = true; writeCount++; };
Prop.prototype.setValueAtTime = function (t, v) {
    this._keys.push({ t: t, v: v });
    this._value = v;
    this._touched = true;
    writeCount++;
};
Prop.prototype.removeKey = function (i) { this._keys.splice(i - 1, 1); };
Prop.prototype.setTemporalEaseAtKey = function () { };
Prop.prototype.addProperty = function (matchName) { return makeEffect(matchName); };

/** 效果参数表（用真实 AE 的参数名，保证名称查找走的是真实路径） */
var EFFECT_DEFS = {
    "ADBE Turbulent Displace": ["Size", "Amount", "Offset", "Complexity", "Evolution"],
    "ADBE Wave Warp": ["Wave Type", "Wave Height", "Wave Width", "Direction", "Wave Speed", "Pinning", "Phase", "Antialiasing"],
    "ADBE Ripple": ["Center", "Radius", "Width", "Height", "Wave Width", "Wave Speed", "Pinning"],
    "ADBE Twirl": ["Angle", "Twirl Radius", "Twirl Center"],
    "ADBE Mirror": ["Reflection Center", "Reflection Angle"],
    "ADBE Spherize": ["Radius", "Center"],
    "ADBE Offset": ["Shift Center To", "Blend With Original"],
    "ADBE Fractal Noise": ["Fractal Type", "Noise Type", "Invert", "Contrast", "Brightness", "Overflow",
        { name: "Transform", children: ["Scale", "Uniform Scaling", "Scale Width", "Scale Height", "Rotation", "Offset"] },
        "Complexity", { name: "Sub Settings", children: ["Sub Influence", "Sub Scaling"] },
        "Evolution", "Evolution Options"],
    "ADBE Noise": ["Amount of Noise", "Noise Type", "Clipping"],
    "ADBE Median": ["Radius"],
    "ADBE Dust & Scratches": ["Radius", "Threshold"],
    "ADBE Linear Wipe": ["Transition Completion", "Wipe Angle", "Feather"],
    "ADBE Radial Wipe": ["Transition Completion", "Start Angle", "Wipe Center", "Feather"],
    "ADBE Venetian Blinds": ["Transition Completion", "Direction", "Width", "Feather"],
    "ADBE Block Dissolve": ["Transition Completion", "Block Width", "Block Height", "Feather"],
    "ADBE Card Wipe": ["Transition Completion", "Transition Width", "Back Layer", "Rows", "Columns"]
};

function buildChildren(defs) {
    var out = [];
    for (var i = 0; i < defs.length; i++) {
        var d = defs[i];
        if (typeof d === "string") out.push(new Prop(d, 0));
        else out.push(new Prop(d.name, 0, true, buildChildren(d.children)));
    }
    return out;
}

function makeEffect(matchName) {
    var defs = EFFECT_DEFS[matchName];
    if (!defs) throw new Error("unknown effect " + matchName);
    var fx = new Prop("effect:" + matchName, 0, true, buildChildren(defs));
    return fx;
}

/* --- 图层 --- */
function makeMask() {
    var m = new Prop("Mask 1", 0, true, [
        new Prop("Mask Shape", 0),
        new Prop("Mask Feather", [0, 0]),
        new Prop("Mask Opacity", 100),
        new Prop("Mask Offset", 0)
    ]);
    m.maskMode = MaskMode.ADD;
    m.inverted = false;
    return m;
}
function makeMaskParade() {
    var parade = new Prop("Masks", 0, true, []);
    parade.addProperty = function () {
        var m = makeMask();
        parade._children.push(m);
        return m;
    };
    return parade;
}

function makeLayer(comp, name) {
    var L = {};
    L.name = name;
    L.width = comp.width;
    L.height = comp.height;
    L.inPoint = 0;
    L.outPoint = comp.duration;
    L.containingComp = comp;
    L.blendingMode = BlendingMode.NORMAL;
    L.selected = false;

    var effects = new Prop("Effects", 0, true, []);
    effects.addProperty = function (matchName) {
        var fx = makeEffect(matchName);
        effects._children.push(fx);
        return fx;
    };
    var masks = makeMaskParade();
    var transform = new Prop("Transform", 0, true, [
        new Prop("Anchor Point", [comp.width / 2, comp.height / 2]),
        new Prop("Position", [comp.width / 2, comp.height / 2]),
        new Prop("Scale", [100, 100]),
        new Prop("Rotation", 0),
        new Prop("Opacity", 100)
    ]);

    L.property = function (key) {
        switch (key) {
            case "ADBE Effect Parade": return effects;
            case "ADBE Mask Parade": return masks;
            case "ADBE Transform Group": return transform;
            default: throw new Error("no layer property " + key);
        }
    };
    L.__effects = effects;
    return L;
}

function makeComp() {
    var comp = {};
    comp.width = 1920;
    comp.height = 1080;
    comp.pixelAspect = 1;
    comp.duration = 10;
    comp.time = 1.5;
    comp._layers = [];
    comp.selectedLayers = [];
    comp.layers = {
        addSolid: function (color, name, w, h, pa, dur) {
            var l = makeLayer(comp, name);
            comp._layers.push(l);
            comp.selectedLayers = [l];
            return l;
        }
    };
    comp.numLayers = 0;
    return comp;
}

var comp = makeComp();
var layer = makeLayer(comp, "测试图层");
comp._layers.push(layer);
comp.selectedLayers = [layer];

global.app = {
    project: { activeItem: comp },
    beginUndoGroup: function () { },
    endUndoGroup: function () { }
};

/* ---------------- 载入脚本，拿到 PRESETS ---------------- */

var src = fs.readFileSync(path.join(__dirname, "..", "AE_FX_Toolbox.jsx"), "utf8");
src = src.replace("\n    var ui = fuBuildUI(thisObj);\n    return ui;", "\n    return PRESETS;");
if (src.indexOf("return PRESETS;") === -1) {
    console.error("无法从脚本中截获预设表，测试中止。");
    process.exit(1);
}
global.__PRESETS = null;
src = src.replace("(function (thisObj) {", "global.__PRESETS = (function (thisObj) {");
(new Function(src))();

var PRESETS = global.__PRESETS;
if (!PRESETS || !PRESETS.length) {
    console.error("预设表为空。");
    process.exit(1);
}

/* ---------------- 逐条跑 ---------------- */

var fail = 0;
var cfg = { comp: comp, dur: 1.0, k: 1.0, ease: true };

for (var i = 0; i < PRESETS.length; i++) {
    var p = PRESETS[i];
    var before = writeCount;
    try {
        var target = p.target === "comp" ? null : layer;
        if (target) {
            target.__effects._children.length = 0;
            target.property("ADBE Mask Parade")._children.length = 0;
        }
        var r = p.apply(target, cfg);
        var wrote = writeCount - before;
        if (r === false) {
            console.log("  ! " + p.id + " " + p.name + " —— 返回 false（效果可能不存在）");
            fail++;
        } else if (wrote === 0) {
            console.log("  ! " + p.id + " " + p.name + " —— 没有写入任何参数");
            fail++;
        } else {
            console.log("  ok " + p.id + "  " + p.cat + " / " + p.name + "  (" + wrote + " 次写入)");
        }
    } catch (e) {
        console.log("  X " + p.id + " " + p.name + " —— " + e.message);
        fail++;
    }
}

console.log("\n总计 " + PRESETS.length + " 个预设，失败 " + fail + " 个。");
process.exit(fail ? 1 : 0);
