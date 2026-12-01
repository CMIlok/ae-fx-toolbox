/**
 * AE FX 工具箱  v1.0.0
 * ------------------------------------------------------------------
 * After Effects 脚本面板（ExtendScript / ScriptUI）
 * 内置 33 组动画预设：扭曲 / 杂色 / 遮罩 / 转场
 *
 * 安装：把本文件放进
 *   Windows: C:\Program Files\Adobe\Adobe After Effects <版本>\Support Files\Scripts\ScriptUI Panels\
 *   macOS:   /Applications/Adobe After Effects <版本>/Scripts/ScriptUI Panels/
 * 然后在 AE 菜单「窗口」里点开 "AE_FX_Toolbox.jsx" 即可停靠使用。
 *
 * 许可：MIT
 * ------------------------------------------------------------------
 */

(function (thisObj) {

    var VERSION = "1.0.0";
    var TITLE = "AE FX 工具箱";
    var REPO = "https://github.com/";

    /* ==========================================================
     * 一、基础工具层
     * ========================================================== */

    function fuActComp() {
        var it = app.project ? app.project.activeItem : null;
        if (it && it instanceof CompItem) return it;
        return null;
    }

    function fuSelLayers(comp) {
        var out = [], i;
        for (i = 0; i < comp.selectedLayers.length; i++) {
            out.push(comp.selectedLayers[i]);
        }
        return out;
    }

    /** 给图层添加效果（matchName 与界面语言无关） */
    function fuAdd(layer, matchName) {
        var parade = null;
        try { parade = layer.property("ADBE Effect Parade"); } catch (e) { parade = null; }
        if (!parade) return null;
        try { return parade.addProperty(matchName); } catch (e) { return null; }
    }

    /** 去掉空白、标点、大小写差异，用于参数名比对 */
    function fuNorm(s) {
        if (s === null || s === undefined) return "";
        s = String(s);
        s = s.replace(/^\s+|\s+$/g, "");
        s = s.replace(/[：:（）()【】\[\]\s·、，,.\"'']/g, "");
        return s.toLowerCase();
    }

    /** 在效果里按名字（中/英任意一种）递归查找参数 */
    function fuSearchByName(container, names, depth) {
        if (!container || depth < 0) return null;
        var n = 0, i, p;
        try { n = container.numProperties; } catch (e) { return null; }
        if (!n) return null;
        // 1) 精确匹配
        for (i = 1; i <= n; i++) {
            try { p = container.property(i); } catch (e) { p = null; }
            if (!p) continue;
            if (p.propertyType === PropertyType.GROUP) continue;
            var nm = fuNorm(p.name), j;
            for (j = 0; j < names.length; j++) {
                if (nm === fuNorm(names[j])) return p;
            }
        }
        // 2) 包含匹配（只对长度 >= 2 的关键词生效）
        for (i = 1; i <= n; i++) {
            try { p = container.property(i); } catch (e) { p = null; }
            if (!p) continue;
            if (p.propertyType === PropertyType.GROUP) continue;
            var nm2 = fuNorm(p.name), j2;
            for (j2 = 0; j2 < names.length; j2++) {
                var key = fuNorm(names[j2]);
                if (key.length >= 2 && nm2.indexOf(key) !== -1) return p;
            }
        }
        // 3) 递归进组
        for (i = 1; i <= n; i++) {
            try { p = container.property(i); } catch (e) { p = null; }
            if (!p || p.propertyType !== PropertyType.GROUP) continue;
            var r = fuSearchByName(p, names, depth - 1);
            if (r) return r;
        }
        return null;
    }

    /**
     * 取效果参数：先按名字（中/英）找，找不到再用索引兜底。
     * 索引兜底保证中文界面下即使名字对不上也能工作。
     */
    function fuParam(fx, idx, names) {
        if (!fx) return null;
        var p = null;
        if (names && names.length) {
            p = fuSearchByName(fx, names, 2);
            if (p) return p;
        }
        if (typeof idx === "number" && idx > 0) {
            try { p = fx.property(idx); } catch (e) { p = null; }
            if (p && p.propertyType === PropertyType.GROUP) p = null;
            if (p) return p;
        }
        return null;
    }

    function fuSet(prop, v) {
        if (!prop) return false;
        try { prop.setValue(v); return true; } catch (e) { return false; }
    }

    function fuKey(prop, t, v) {
        if (!prop) return false;
        try { prop.setValueAtTime(t, v); return true; } catch (e) { return false; }
    }

    function fuClear(prop) {
        if (!prop) return;
        var guard = 0;
        try {
            while (prop.numKeys > 0 && guard < 400) {
                prop.removeKey(1);
                guard++;
            }
        } catch (e) { }
    }

    /** 给所有关键帧打缓动 */
    function fuEase(prop, inf, outf) {
        if (!prop || !prop.numKeys) return;
        if (typeof inf !== "number") inf = 33;
        if (typeof outf !== "number") outf = 33;
        var dim = 1, i, v;
        try {
            v = prop.value;
            if (v && typeof v.length === "number") dim = v.length;
        } catch (e) { }
        var aIn = [], aOut = [];
        for (i = 0; i < dim; i++) {
            aIn.push(new KeyframeEase(0, inf));
            aOut.push(new KeyframeEase(0, outf));
        }
        for (i = 1; i <= prop.numKeys; i++) {
            try { prop.setTemporalEaseAtKey(i, aIn, aOut); } catch (e) { }
        }
    }

    function fuExpr(prop, expr) {
        if (!prop) return;
        try { prop.expression = expr; } catch (e) { }
    }

    /** 计算动画时间区间：优先从当前时间指示器开始 */
    function fuRange(layer, cfg) {
        var comp = layer.containingComp;
        var start = layer.inPoint;
        var t = comp.time;
        if (t >= layer.inPoint && t <= layer.outPoint) start = t;
        var limit = Math.min(layer.outPoint, comp.duration);
        var end = start + cfg.dur;
        if (end > limit) end = limit;
        if (end - start < 0.08) {
            end = Math.min(start + 0.6, comp.duration);
        }
        return [start, end];
    }

    function fuCompRange(cfg) {
        var comp = cfg.comp;
        var start = comp.time;
        var end = start + cfg.dur;
        if (end > comp.duration) end = comp.duration;
        if (end - start < 0.08) end = Math.min(start + 0.6, comp.duration);
        return [start, end];
    }

    function fuSolid(comp, color, name) {
        try {
            return comp.layers.addSolid(
                color || [0.5, 0.5, 0.5], name || "FU_纯色",
                comp.width, comp.height, comp.pixelAspect, comp.duration
            );
        } catch (e) {
            return null;
        }
    }

    function fuOpacity(layer) {
        var tr = null, op = null;
        try { tr = layer.property("ADBE Transform Group"); } catch (e) { }
        if (!tr) return null;
        try { op = tr.property("ADBE Opacity"); } catch (e) { }
        return op;
    }

    function fuTransform(layer, matchName) {
        try { return layer.property("ADBE Transform Group").property(matchName); }
        catch (e) { return null; }
    }

    /* ---------- 遮罩 ---- */

    function fuAddMask(layer) {
        var parade = null;
        try { parade = layer.property("ADBE Mask Parade"); } catch (e) { }
        if (!parade) return null;
        try { return parade.addProperty("Mask"); } catch (e) { return null; }
    }

    function fuMaskShape(mask) {
        if (!mask) return null;
        var s = null;
        try { s = mask.property("ADBE Mask Shape"); } catch (e) { }
        if (!s) { try { s = mask.maskPath; } catch (e) { } }
        return s;
    }

    function fuMaskFeather(mask) {
        var p = null;
        try { p = mask.property("ADBE Mask Feather"); } catch (e) { }
        if (!p) { try { p = mask.maskFeather; } catch (e) { } }
        return p;
    }

    function fuMaskExpansion(mask) {
        var p = null;
        try { p = mask.property("ADBE Mask Offset"); } catch (e) { }
        if (!p) { try { p = mask.maskExpansion; } catch (e) { } }
        return p;
    }

    /** 生成椭圆 Shape（4 顶点贝塞尔近似） */
    function fuEllipse(cx, cy, rx, ry) {
        var k = 0.5523;
        var s = new Shape();
        s.closed = true;
        s.vertices = [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]];
        s.inTangents = [[0, -k * ry], [k * rx, 0], [0, k * ry], [-k * rx, 0]];
        s.outTangents = [[0, k * ry], [-k * rx, 0], [0, -k * ry], [k * rx, 0]];
        return s;
    }

    /** 生成矩形 Shape */
    function fuRect(cx, cy, hw, hh) {
        var s = new Shape();
        s.closed = true;
        s.vertices = [
            [cx + hw, cy - hh], [cx + hw, cy + hh],
            [cx - hw, cy + hh], [cx - hw, cy - hh]
        ];
        s.inTangents = [[0, 0], [0, 0], [0, 0], [0, 0]];
        s.outTangents = [[0, 0], [0, 0], [0, 0], [0, 0]];
        return s;
    }

    /* ==========================================================
     * 二、预设库
     * ========================================================== */

    var PRESETS = [];

    function reg(id, cat, name, desc, target, fn) {
        PRESETS.push({
            id: id, cat: cat, name: name, desc: desc,
            target: target, apply: fn
        });
    }

    /* ---------------- 2.1 扭曲 ---------------- */

    reg("d01", "扭曲", "湍流呼吸扭曲",
        "湍流量 0 → 峰值 → 0，画面像水面一样鼓动。适合卡牌、LOGO 的呼吸感。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Turbulent Displace");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Size", "大小"]), 70);
            fuSet(fuParam(fx, 4, ["Complexity", "复杂度"]), 2);
            fuSet(fuParam(fx, 3, ["Offset", "偏移"]), [l.width / 2, l.height / 2]);
            var amt = fuParam(fx, 2, ["Amount", "数量"]);
            var r = fuRange(l, c);
            fuClear(amt);
            fuKey(amt, r[0], 0);
            fuKey(amt, (r[0] + r[1]) / 2, 80 * c.k);
            fuKey(amt, r[1], 0);
            if (c.ease) fuEase(amt, 66, 66);
            fuExpr(fuParam(fx, 5, ["Evolution", "演化"]), "time * 120");
            return true;
        });

    reg("d02", "扭曲", "故障抖动",
        "高频随机位移 + 快速演化，做出信号干扰、电子故障的抽搐感。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Turbulent Displace");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Size", "大小"]), 25);
            fuSet(fuParam(fx, 4, ["Complexity", "复杂度"]), 1);
            fuSet(fuParam(fx, 3, ["Offset", "偏移"]), [l.width / 2, l.height / 2]);
            fuExpr(fuParam(fx, 2, ["Amount", "数量"]), "wiggle(14, " + (70 * c.k) + ")");
            fuExpr(fuParam(fx, 5, ["Evolution", "演化"]), "time * 900");
            return true;
        });

    reg("d03", "扭曲", "液态流动",
        "大尺度慢速扭曲，画面像果冻一样柔软流动，适合背景氛围层。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Turbulent Displace");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Size", "大小"]), 220);
            fuSet(fuParam(fx, 4, ["Complexity", "复杂度"]), 4);
            fuSet(fuParam(fx, 3, ["Offset", "偏移"]), [l.width / 2, l.height / 2]);
            var amt = fuParam(fx, 2, ["Amount", "数量"]);
            var r = fuRange(l, c);
            fuClear(amt);
            fuKey(amt, r[0], 12 * c.k);
            fuKey(amt, r[1], 55 * c.k);
            if (c.ease) fuEase(amt, 33, 33);
            fuExpr(fuParam(fx, 5, ["Evolution", "演化"]), "time * 70");
            return true;
        });

    reg("d04", "扭曲", "波浪涌动",
        "波浪扭曲持续滚动，像旗帜、水面、热浪。可叠加在标题上做呼吸。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Wave Warp");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Wave Height", "波浪高度"]), 30 * c.k);
            fuSet(fuParam(fx, 3, ["Wave Width", "波浪宽度"]), 200);
            fuSet(fuParam(fx, 5, ["Wave Speed", "波浪速度"]), 1.4);
            fuSet(fuParam(fx, 7, ["Phase", "相位"]), 0);
            return true;
        });

    reg("d05", "扭曲", "同心涟漪",
        "从中心一圈圈漾开的涟漪，冲击波、扩散光晕的常用做法。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Ripple");
            if (!fx) return false;
            var cx = l.width / 2, cy = l.height / 2;
            fuSet(fuParam(fx, 1, ["Center", "中心", "中心点"]), [cx, cy]);
            var radius = fuParam(fx, 2, ["Radius", "半径"]);
            var r = fuRange(l, c);
            fuClear(radius);
            fuKey(radius, r[0], 10);
            fuKey(radius, r[1], Math.max(l.width, l.height) * 0.9);
            if (c.ease) fuEase(radius, 66, 66);
            return true;
        });

    reg("d06", "扭曲", "漩涡旋转",
        "旋转扭曲从 0° 转到 360°，做传送门、吸入、转场前奏。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Twirl");
            if (!fx) return false;
            fuSet(fuParam(fx, 3, ["Center", "中心", "中心点"]), [l.width / 2, l.height / 2]);
            var ang = fuParam(fx, 1, ["Angle", "角度"]);
            var r = fuRange(l, c);
            fuClear(ang);
            fuKey(ang, r[0], 0);
            fuKey(ang, r[1], 360 * c.k);
            if (c.ease) fuEase(ang, 33, 33);
            return true;
        });

    reg("d07", "扭曲", "万花筒镜像",
        "镜像角度持续旋转，做出万花筒、无限反射的炫光背景。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Mirror");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Center", "中心", "中心点"]), [l.width / 2, l.height / 2]);
            var ang = fuParam(fx, 2, ["Angle", "角度"]);
            var r = fuRange(l, c);
            fuClear(ang);
            fuKey(ang, r[0], 0);
            fuKey(ang, r[1], 180 * c.k);
            if (c.ease) fuEase(ang, 33, 33);
            return true;
        });

    reg("d08", "扭曲", "球面鼓胀",
        "球面化半径从 0 撑到最大，做出凸起、爆炸、能量球的鼓包。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Spherize");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Center", "中心", "中心点"]), [l.width / 2, l.height / 2]);
            var radius = fuParam(fx, 1, ["Radius", "半径"]);
            var r = fuRange(l, c);
            fuClear(radius);
            fuKey(radius, r[0], 5);
            fuKey(radius, r[1] , Math.min(l.width, l.height) * 0.55);
            if (c.ease) fuEase(radius, 66, 66);
            return true;
        });

    reg("d09", "扭曲", "无缝滚动",
        "位移偏移做无限循环滚动，首尾无缝，适合纹理、云层、跑马背景。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Offset");
            if (!fx) return false;
            var shift = fuParam(fx, 1, ["Shift Center To", "将中心移位至", "移位中心至"]);
            var r = fuRange(l, c);
            fuClear(shift);
            fuKey(shift, r[0], [l.width / 2, l.height / 2]);
            fuKey(shift, r[1], [l.width / 2 + l.width, l.height / 2]);
            fuExpr(shift, "loopOut('cycle')");
            if (c.ease) fuEase(shift, 0, 0);
            return true;
        });

    reg("d10", "扭曲", "磁力震颤",
        "位置高频微抖 + 轻微湍流，做磁力吸附、不稳定的电流感。", "layer",
        function (l, c) {
            var pos = fuTransform(l, "ADBE Position");
            if (pos) {
                fuExpr(pos, "wiggle(18, " + (5 * c.k) + ")");
            }
            var fx = fuAdd(l, "ADBE Turbulent Displace");
            if (fx) {
                fuSet(fuParam(fx, 1, ["Size", "大小"]), 18);
                fuExpr(fuParam(fx, 2, ["Amount", "数量"]), "wiggle(9, " + (18 * c.k) + ")");
                fuExpr(fuParam(fx, 5, ["Evolution", "演化"]), "time * 600");
            }
            return true;
        });

    /* ---------------- 2.2 杂色 ---------------- */

    reg("n01", "杂色", "分形噪波铺底",
        "新建一层动态分形噪波，用「滤色」压在上面，快速铺颗粒质感。", "comp",
        function (l, c) {
            var layer = fuSolid(c.comp, [0.5, 0.5, 0.5], "FX_分形噪波");
            if (!layer) return false;
            var fx = fuAdd(layer, "ADBE Fractal Noise");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Fractal Type", "分形类型"]), 1);
            fuSet(fuParam(fx, 4, ["Contrast", "对比度"]), 220);
            fuSet(fuParam(fx, 5, ["Brightness", "亮度"]), -8);
            fuSet(fuParam(fx, 8, ["Complexity", "复杂度"]), 3);
            fuExpr(fuParam(fx, 0, ["Evolution", "演化"]), "time * 350");
            try { layer.blendingMode = BlendingMode.SCREEN; } catch (e) { }
            fuSet(fuOpacity(layer), 45 * c.k);
            return true;
        });

    reg("n02", "杂色", "颗粒噪点叠加",
        "纯色层 + 噪波效果，叠加模式压出胶片颗粒，做旧片、复古质感。", "comp",
        function (l, c) {
            var layer = fuSolid(c.comp, [0.5, 0.5, 0.5], "FX_颗粒");
            if (!layer) return false;
            var fx = fuAdd(layer, "ADBE Noise");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Amount of Noise", "噪波数量", "数量"]), 35 * c.k);
            try { fuParam(fx, 2, ["Noise Type", "噪波类型"]).setValue(0); } catch (e) { }
            try { fuParam(fx, 3, ["Noise Animate", "噪波动画", "动画噪波"]).setValue(true); } catch (e) { }
            try { layer.blendingMode = BlendingMode.OVERLAY; } catch (e) { }
            fuSet(fuOpacity(layer), 30 * c.k);
            return true;
        });

    reg("n03", "杂色", "电视雪花",
        "高对比动态噪波 +「相加」模式，做出老电视雪花、信号丢失画面。", "comp",
        function (l, c) {
            var layer = fuSolid(c.comp, [0, 0, 0], "FX_雪花");
            if (!layer) return false;
            var fx = fuAdd(layer, "ADBE Fractal Noise");
            if (!fx) return false;
            fuSet(fuParam(fx, 4, ["Contrast", "对比度"]), 400);
            fuSet(fuParam(fx, 5, ["Brightness", "亮度"]), 0);
            fuSet(fuParam(fx, 8, ["Complexity", "复杂度"]), 1);
            fuExpr(fuParam(fx, 0, ["Evolution", "演化"]), "time * 3000");
            try { layer.blendingMode = BlendingMode.ADD; } catch (e) { }
            fuSet(fuOpacity(layer), 55 * c.k);
            return true;
        });

    reg("n04", "杂色", "扫描线干扰",
        "横向拉伸的噪波 + 透明度闪烁，模拟扫描线、监控画面干扰。", "comp",
        function (l, c) {
            var layer = fuSolid(c.comp, [0.4, 0.4, 0.4], "FX_扫描线");
            if (!layer) return false;
            var fx = fuAdd(layer, "ADBE Fractal Noise");
            if (!fx) return false;
            fuSet(fuParam(fx, 4, ["Contrast", "对比度"]), 320);
            fuExpr(fuParam(fx, 0, ["Evolution", "演化"]), "time * 1200");
            var scale = fuParam(fx, 0, ["Scale", "缩放"]);
            fuSet(scale, 6);
            try { layer.blendingMode = BlendingMode.OVERLAY; } catch (e) { }
            var op = fuOpacity(layer);
            fuExpr(op, "Math.max(0, " + (35 * c.k) + " + random(-" + (12 * c.k) + ", " + (12 * c.k) + "))");
            return true;
        });

    reg("n05", "杂色", "色块消融",
        "中间值半径 25 → 0，像素块逐渐聚合成清晰画面，做马赛克出场。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Median");
            if (!fx) return false;
            var radius = fuParam(fx, 1, ["Radius", "半径"]);
            var r = fuRange(l, c);
            fuClear(radius);
            fuKey(radius, r[0], 25 * c.k);
            fuKey(radius, r[1], 0);
            if (c.ease) fuEase(radius, 33, 66);
            return true;
        });

    reg("n06", "杂色", "灰尘划痕",
        "灰尘与划痕效果，半径从大到小，模拟老胶片清理、脏污退去。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Dust & Scratches");
            if (!fx) return false;
            var radius = fuParam(fx, 1, ["Radius", "半径"]);
            var r = fuRange(l, c);
            fuClear(radius);
            fuKey(radius, r[0], 8 * c.k);
            fuKey(radius, r[1], 1);
            if (c.ease) fuEase(radius, 33, 66);
            return true;
        });

    reg("n07", "杂色", "通道噪波抖动",
        "噪波 + 随机闪烁，模拟 RGB 通道错乱、信号失真。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Noise");
            if (!fx) return false;
            fuSet(fuParam(fx, 1, ["Amount of Noise", "噪波数量", "数量"]), 20 * c.k);
            try { fuParam(fx, 3, ["Noise Animate", "噪波动画", "动画噪波"]).setValue(true); } catch (e) { }
            var op = fuOpacity(l);
            fuExpr(op, "100 - random(0, " + (30 * c.k) + ")");
            return true;
        });

    /* ---------------- 2.3 遮罩 ---------------- */

    reg("m01", "遮罩", "圆形扩散显现",
        "以中心为原点由小扩大的椭圆遮罩，配羽化，卡牌、头像的标准出场。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (!sh) return false;
            var w = l.width, h = l.height, cx = w / 2, cy = h / 2;
            var r = fuRange(l, c);
            fuClear(sh);
            fuKey(sh, r[0], fuEllipse(cx, cy, w * 0.015, h * 0.015));
            fuKey(sh, r[1], fuEllipse(cx, cy, w * 0.85, h * 0.85));
            if (c.ease) fuEase(sh, 66, 66);
            var fea = fuMaskFeather(mask);
            fuSet(fea, [30 * c.k, 30 * c.k]);
            return true;
        });

    reg("m02", "遮罩", "矩形展开",
        "矩形遮罩从一条细线向上下拉开，做硬切的板块展开。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (!sh) return false;
            var w = l.width, h = l.height, cx = w / 2, cy = h / 2;
            var r = fuRange(l, c);
            fuClear(sh);
            fuKey(sh, r[0], fuRect(cx, cy, w * 0.5, 2));
            fuKey(sh, r[1], fuRect(cx, cy, w * 0.5, h * 0.5));
            if (c.ease) fuEase(sh, 66, 66);
            fuSet(fuMaskFeather(mask), [4 * c.k, 4 * c.k]);
            return true;
        });

    reg("m03", "遮罩", "羽化边缘呼吸",
        "遮罩羽化值来回变化，边缘由硬到柔和地呼吸，做氛围光、暗角。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (sh) fuSet(sh, fuEllipse(l.width / 2, l.height / 2, l.width * 0.48, l.height * 0.48));
            var fea = fuMaskFeather(mask);
            if (!fea) return false;
            fuExpr(fea, "f = " + (60 * c.k) + " + " + (30 * c.k) + " * Math.sin(time * 2.2); [f, f]");
            return true;
        });

    reg("m04", "遮罩", "全屏收拢",
        "整块画布向外收拢（遮罩扩展反向动画），干净利落的主体聚焦。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (sh) {
                fuSet(sh, fuRect(l.width / 2, l.height / 2, l.width * 0.5, l.height * 0.5));
            }
            var exp = fuMaskExpansion(mask);
            if (!exp) return false;
            var r = fuRange(l, c);
            fuClear(exp);
            fuKey(exp, r[0], -Math.max(l.width, l.height) * c.k);
            fuKey(exp, r[1], 0);
            if (c.ease) fuEase(exp, 66, 66);
            fuSet(fuMaskFeather(mask), [8 * c.k, 8 * c.k]);
            return true;
        });

    reg("m05", "遮罩", "双遮罩镂空",
        "一层实心遮罩 + 一层相减遮罩，中心挖洞并逐渐放大，做聚焦框、开孔。", "layer",
        function (l, c) {
            var m1 = fuAddMask(l);
            if (!m1) return false;
            var s1 = fuMaskShape(m1);
            if (s1) fuSet(s1, fuRect(l.width / 2, l.height / 2, l.width * 0.5, l.height * 0.5));
            try { m1.maskMode = MaskMode.ADD; } catch (e) { }

            var m2 = fuAddMask(l);
            if (!m2) return false;
            var s2 = fuMaskShape(m2);
            if (s2) fuSet(s2, fuEllipse(l.width / 2, l.height / 2, 30, 30));
            try { m2.maskMode = MaskMode.SUBTRACT; } catch (e) { }
            try { m2.inverted = false; } catch (e) { }

            var exp = fuMaskExpansion(m2);
            if (exp) {
                var r = fuRange(l, c);
                fuClear(exp);
                fuKey(exp, r[0], 0);
                fuKey(exp, r[1], Math.min(l.width, l.height) * 0.5 * c.k);
                if (c.ease) fuEase(exp, 66, 66);
            }
            fuSet(fuMaskFeather(m2), [6 * c.k, 6 * c.k]);
            return true;
        });

    reg("m06", "遮罩", "抖动边缘",
        "遮罩扩展值持续抖动，边缘像被电击、发热一样跳动。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (sh) fuSet(sh, fuRect(l.width / 2, l.height / 2, l.width * 0.46, l.height * 0.46));
            var exp = fuMaskExpansion(mask);
            fuExpr(exp, "wiggle(16, " + (18 * c.k) + ")");
            fuSet(fuMaskFeather(mask), [20 * c.k, 20 * c.k]);
            return true;
        });

    reg("m07", "遮罩", "遮罩溶解",
        "遮罩不透明度 + 羽化联动，画面像被雾化溶解掉。", "layer",
        function (l, c) {
            var mask = fuAddMask(l);
            if (!mask) return false;
            var sh = fuMaskShape(mask);
            if (sh) fuSet(sh, fuRect(l.width / 2, l.height / 2, l.width * 0.5, l.height * 0.5));
            var fea = fuMaskFeather(mask);
            var op = null;
            try { op = mask.property("ADBE Mask Opacity"); } catch (e) { }
            if (!op) { try { op = mask.maskOpacity; } catch (e) { } }
            var r = fuRange(l, c);
            if (fea) {
                fuClear(fea);
                fuKey(fea, r[0], [0, 0]);
                fuKey(fea, r[1], [200 * c.k, 200 * c.k]);
                if (c.ease) fuEase(fea, 33, 33);
            }
            if (op) {
                fuClear(op);
                fuKey(op, r[0], 100);
                fuKey(op, r[1], 0);
                if (c.ease) fuEase(op, 33, 33);
            }
            return true;
        });

    /* ---------------- 2.4 转场 ---------------- */

    reg("t01", "转场", "线性擦除",
        "从左到右扫开画面，最百搭的硬转场。用在「进场」素材上。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Linear Wipe");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Wipe Angle", "擦除角度"]), 0);
            fuSet(fuParam(fx, 3, ["Feather", "羽化"]), 30 * c.k);
            var tc = fuParam(fx, 1, ["Transition Completion", "过渡完成"]);
            var r = fuRange(l, c);
            fuClear(tc);
            fuKey(tc, r[0], 100);
            fuKey(tc, r[1], 0);
            if (c.ease) fuEase(tc, 66, 66);
            return true;
        });

    reg("t02", "转场", "径向擦除",
        "像表针一样旋转扫开，冲击力强，适合游戏素材的爆点切入。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Radial Wipe");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Start Angle", "起始角度"]), -90);
            fuSet(fuParam(fx, 3, ["Wipe Center", "擦除中心"]), [l.width / 2, l.height / 2]);
            fuSet(fuParam(fx, 4, ["Feather", "羽化"]), 40 * c.k);
            var tc = fuParam(fx, 1, ["Transition Completion", "过渡完成"]);
            var r = fuRange(l, c);
            fuClear(tc);
            fuKey(tc, r[0], 100);
            fuKey(tc, r[1], 0);
            if (c.ease) fuEase(tc, 66, 66);
            return true;
        });

    reg("t03", "转场", "百叶窗",
        "条状百叶依次揭开，节奏感强，适合多段快剪的素材。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Venetian Blinds");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Direction", "方向"]), 90);
            fuSet(fuParam(fx, 3, ["Width", "宽度"]), 24);
            fuSet(fuParam(fx, 4, ["Feather", "羽化"]), 8 * c.k);
            var tc = fuParam(fx, 1, ["Transition Completion", "过渡完成"]);
            var r = fuRange(l, c);
            fuClear(tc);
            fuKey(tc, r[0], 100);
            fuKey(tc, r[1], 0);
            if (c.ease) fuEase(tc, 66, 66);
            return true;
        });

    reg("t04", "转场", "方块溶解",
        "像素方块随机溶解出现，赛博、数据化的科技感转场。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Block Dissolve");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Block Width", "块宽度"]), 40);
            fuSet(fuParam(fx, 3, ["Block Height", "块高度"]), 40);
            fuSet(fuParam(fx, 4, ["Feather", "羽化"]), 2);
            var tc = fuParam(fx, 1, ["Transition Completion", "过渡完成"]);
            var r = fuRange(l, c);
            fuClear(tc);
            fuKey(tc, r[0], 100);
            fuKey(tc, r[1], 0);
            if (c.ease) fuEase(tc, 66, 66);
            return true;
        });

    reg("t05", "转场", "翻卡转场",
        "卡片翻面式转场，做卡牌、面板翻转最对味（需要 AE 自带翻卡转场效果）。", "layer",
        function (l, c) {
            var fx = fuAdd(l, "ADBE Card Wipe");
            if (!fx) return false;
            fuSet(fuParam(fx, 2, ["Transition Width", "过渡宽度"]), 30);
            var tc = fuParam(fx, 1, ["Transition Completion", "过渡完成"]);
            if (!tc) return false;
            var r = fuRange(l, c);
            fuClear(tc);
            fuKey(tc, r[0], 100);
            fuKey(tc, r[1], 0);
            if (c.ease) fuEase(tc, 66, 66);
            return true;
        });

    reg("t06", "转场", "缩放回弹",
        "从 40% 弹到 112% 再回落到 100%，游戏素材最常用的「弹出」节奏。", "layer",
        function (l, c) {
            var sc = fuTransform(l, "ADBE Scale");
            if (!sc) return false;
            var r = fuRange(l, c);
            var span = r[1] - r[0];
            fuClear(sc);
            fuKey(sc, r[0], [40, 40]);
            fuKey(sc, r[0] + span * 0.6, [112, 112]);
            fuKey(sc, r[1], [100, 100]);
            if (c.ease) {
                fuEase(sc, 70, 30);
            }
            return true;
        });

    reg("t07", "转场", "位移推镜",
        "从侧边快速推进到位，配合缓出，做镜头推近、滑入。", "layer",
        function (l, c) {
            var pos = fuTransform(l, "ADBE Position");
            if (!pos) return false;
            var base = null;
            try { base = pos.value; } catch (e) { }
            if (!base) return false;
            var r = fuRange(l, c);
            fuClear(pos);
            fuKey(pos, r[0], [base[0] + l.width * 0.9 * c.k, base[1]]);
            fuKey(pos, r[1], base);
            if (c.ease) fuEase(pos, 30, 85);
            return true;
        });

    reg("t08", "转场", "故障切镜",
        "位置随机跳帧 + 湍流抖动 + 透明度闪烁，故障风格的硬切。", "layer",
        function (l, c) {
            var pos = fuTransform(l, "ADBE Position");
            var op = fuOpacity(l);
            var r = fuRange(l, c);
            var span = r[1] - r[0];
            if (pos) {
                var base = null;
                try { base = pos.value; } catch (e) { }
                if (base) {
                    fuClear(pos);
                    var n = 6, i;
                    for (i = 0; i < n; i++) {
                        var tt = r[0] + span * (i / n);
                        var dx = (Math.random() * 2 - 1) * l.width * 0.06 * c.k * (1 - i / n);
                        fuKey(pos, tt, [base[0] + dx, base[1]]);
                    }
                    fuKey(pos, r[1], base);
                }
            }
            if (op) {
                fuClear(op);
                fuKey(op, r[0], 0);
                fuKey(op, r[0] + span * 0.5, 100);
                fuKey(op, r[1], 100);
            }
            var fx = fuAdd(l, "ADBE Turbulent Displace");
            if (fx) {
                fuSet(fuParam(fx, 1, ["Size", "大小"]), 20);
                var amt = fuParam(fx, 2, ["Amount", "数量"]);
                fuClear(amt);
                fuKey(amt, r[0], 90 * c.k);
                fuKey(amt, r[1], 0);
                if (c.ease) fuEase(amt, 20, 80);
                fuExpr(fuParam(fx, 5, ["Evolution", "演化"]), "time * 1200");
            }
            return true;
        });

    reg("t09", "转场", "闪光白场",
        "新建白色闪层，透明度 0 → 100 → 0，做节奏重音、镜头切换的白闪。", "comp",
        function (l, c) {
            var layer = fuSolid(c.comp, [1, 1, 1], "FX_白闪");
            if (!layer) return false;
            var op = fuOpacity(layer);
            var r = fuCompRange(c);
            var span = r[1] - r[0];
            fuClear(op);
            fuKey(op, r[0], 0);
            fuKey(op, r[0] + span * 0.15, 100);
            fuKey(op, r[1], 0);
            if (c.ease) fuEase(op, 60, 60);
            try { layer.blendingMode = BlendingMode.SCREEN; } catch (e) { }
            return true;
        });

    /* ==========================================================
     * 三、界面
     * ========================================================== */

    function fuBuildUI(thisObj) {

        var win = (thisObj instanceof Panel)
            ? thisObj
            : new Window("palette", TITLE + "  v" + VERSION, undefined, { resizeable: true });

        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 7;
        win.margins = 12;

        /* --- 标题 --- */
        var head = win.add("group");
        head.alignment = ["fill", "top"];
        head.spacing = 6;
        var titleTxt = head.add("statictext", undefined, TITLE + "  v" + VERSION);
        try {
            titleTxt.graphics.font = ScriptUI.newFont("dialog", ScriptUI.FontStyle.BOLD, 14);
        } catch (e) { }

        /* --- 过滤行 --- */
        var filterRow = win.add("group");
        filterRow.alignment = ["fill", "top"];
        filterRow.spacing = 6;
        var dd = filterRow.add("dropdownlist", undefined, ["全部", "扭曲", "杂色", "遮罩", "转场"]);
        dd.selection = 0;
        dd.preferredSize.width = 86;
        var search = filterRow.add("edittext", undefined, "");
        search.alignment = ["fill", "center"];
        search.helpTip = "输入关键字即时筛选，例如：抖动、擦除、遮罩";

        /* --- 预设列表 --- */
        var list = win.add("listbox", undefined, [], { multiselect: false });
        list.alignment = ["fill", "fill"];
        list.preferredSize = [380, 250];

        /* --- 说明 --- */
        var desc = win.add("statictext", undefined, "", { multiline: true });
        desc.alignment = ["fill", "top"];
        desc.preferredSize = [380, 46];

        /* --- 参数 --- */
        var sp = win.add("panel", undefined, "参数");
        sp.orientation = "column";
        sp.alignChildren = ["left", "top"];
        sp.alignment = ["fill", "top"];
        sp.margins = 12;
        sp.spacing = 7;

        var row1 = sp.add("group");
        row1.add("statictext", undefined, "时长");
        var durBox = row1.add("edittext", undefined, "1.0");
        durBox.characters = 5;
        row1.add("statictext", undefined, "秒");

        var row2 = sp.add("group");
        row2.add("statictext", undefined, "强度");
        var kSlider = row2.add("slider", undefined, 100, 0, 200);
        kSlider.preferredSize.width = 170;
        var kBox = row2.add("edittext", undefined, "100");
        kBox.characters = 4;
        row2.add("statictext", undefined, "%");

        var ckEase = sp.add("checkbox", undefined, "自动缓动关键帧");
        ckEase.value = true;

        /* --- 按钮 --- */
        var btns = win.add("group");
        btns.alignment = ["fill", "top"];
        btns.spacing = 6;
        var bApply = btns.add("button", undefined, "应用到选中图层");
        bApply.alignment = ["fill", "center"];
        var bNew = btns.add("button", undefined, "新建纯色层");
        var bHelp = btns.add("button", undefined, "说明");

        /* --- 逻辑 --- */
        var shown = [];

        function refresh() {
            var cat = dd.selection ? dd.selection.text : "全部";
            var kw = fuNorm(search.text);
            list.removeAll();
            shown = [];
            var i;
            for (i = 0; i < PRESETS.length; i++) {
                var p = PRESETS[i];
                if (cat !== "全部" && p.cat !== cat) continue;
                if (kw.length > 0) {
                    var hay = fuNorm(p.cat + p.name + p.desc + p.id);
                    if (hay.indexOf(kw) === -1) continue;
                }
                shown.push(p);
                list.add("item", p.cat + " · " + p.name);
            }
            list.selection = shown.length ? 0 : null;
            updateDesc();
        }

        function updateDesc() {
            var i = list.selection ? list.selection.index : -1;
            if (i < 0 || i >= shown.length) {
                desc.text = "共 " + PRESETS.length + " 组预设。挑选一条，右侧参数调好后点「应用」。";
                return;
            }
            var p = shown[i];
            var tag = (p.target === "comp") ? "［会新建图层］" : "［作用于选中图层］";
            desc.text = p.desc + "  " + tag;
        }

        function readCfg() {
            var comp = fuActComp();
            var dur = parseFloat(durBox.text);
            if (isNaN(dur) || dur <= 0) dur = 1.0;
            var k = parseFloat(kBox.text);
            if (isNaN(k)) k = 100;
            if (k < 0) k = 0;
            return {
                comp: comp,
                dur: dur,
                k: k / 100,
                ease: ckEase.value === true
            };
        }

        function applySelected(createNew) {
            var i = list.selection ? list.selection.index : -1;
            if (i < 0 || i >= shown.length) {
                alert("请先在列表里选一个预设。");
                return;
            }
            var p = shown[i];
            var comp = fuActComp();
            if (!comp) {
                alert("请先打开并激活一个合成（Comp）。");
                return;
            }
            var cfg = readCfg();
            cfg.comp = comp;

            var targets = [];
            var sels = fuSelLayers(comp);

            if (p.target === "comp") {
                // 需要新建图层的预设：忽略选中
            } else if (createNew) {
                var solid = fuSolid(comp, [0.5, 0.5, 0.5], "FX_" + p.name);
                if (!solid) {
                    alert("新建纯色层失败。");
                    return;
                }
                try {
                    var k2;
                    for (k2 = 0; k2 < comp.numLayers; k2++) comp.layer(k2 + 1).selected = false;
                    solid.selected = true;
                } catch (e) { }
                targets = [solid];
            } else {
                if (!sels.length) {
                    alert("请先在合成中选中至少一个图层。");
                    return;
                }
                targets = sels;
            }

            app.beginUndoGroup("AE FX：" + p.name);
            var ok = 0, idx;
            try {
                if (targets.length === 0) {
                    if (p.apply(null, cfg) !== false) ok = 1;
                } else {
                    for (idx = 0; idx < targets.length; idx++) {
                        if (p.apply(targets[idx], cfg) !== false) ok++;
                    }
                }
            } catch (err) {
                app.endUndoGroup();
                alert("执行「" + p.name + "」出错：\n" + err.toString());
                return;
            }
            app.endUndoGroup();

            if (!ok) {
                alert("「" + p.name + "」没有生效，可能是当前 AE 版本缺少该内置效果。\n" +
                    "建议你把 AE 更新到 CC 2019 以上再试。");
            }
        }

        /* --- 事件绑定 --- */
        dd.onChange = function () { refresh(); };
        search.onChanging = function () { refresh(); };
        list.onChange = function () { updateDesc(); };

        kSlider.onChanging = function () {
            var v = Math.round(kSlider.value);
            kBox.text = String(v);
        };
        kSlider.onChange = kSlider.onChanging;

        kBox.onChanging = function () {
            var v = parseFloat(kBox.text);
            if (!isNaN(v) && v >= 0 && v <= 200) kSlider.value = v;
        };

        bApply.onClick = function () { applySelected(false); };
        bNew.onClick = function () { applySelected(true); };

        bHelp.onClick = function () {
            alert(
                TITLE + "  v" + VERSION + "\n\n" +
                "1. 在「合成」里选中要加动画的图层。\n" +
                "2. 在左侧列表挑一个预设。\n" +
                "3. 调「时长」「强度」，点「应用到选中图层」。\n\n" +
                "· 标着［会新建图层］的预设（噪波、白闪）会自己建纯色层，不用选中。\n" +
                "· 关键帧都从当前时间指示器开始，方便你对着画面调。\n" +
                "· 转场类默认是「进场」（擦除出现）；做「出场」时把该效果的\n" +
                "  「过渡完成」关键帧首尾对调即可（选中关键帧 → 右键 → 关键帧助手）。\n" +
                "· 所有操作都在一个撤销组里，Ctrl+Z 一次即可回退。\n\n" +
                "共 " + PRESETS.length + " 组预设：扭曲 / 杂色 / 遮罩 / 转场。"
            );
        };

        refresh();

        if (win instanceof Window) {
            win.center();
            win.show();
        } else {
            win.layout.layout(true);
            win.layout.resize();
            win.onResizing = win.onResize = function () { this.layout.resize(); };
        }
        return win;
    }

    var ui = fuBuildUI(thisObj);
    return ui;

})(this);
