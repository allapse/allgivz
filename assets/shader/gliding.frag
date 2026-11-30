precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_volume;
uniform float u_volume_smooth;
uniform float u_last_volume;
uniform vec2 u_orient;
uniform float u_intensity;
uniform float u_complexity;
uniform float u_speed;
uniform float u_fps;
uniform float u_bpm;
uniform float u_darkGlow;
uniform float u_camIndex; // 0:左, 1:前, 2:上, 3:右, 4:後, 5:下
uniform sampler2D u_prevFrame;

#define PI 3.14159265359

float signPow(float val, float pt) {
    float mag = max(abs(val), 0.0001);
    return sign(val) * pow(mag, pt);
}

vec3 getCamDir(float idx) {
    int i = int(mod(floor(idx + 0.5), 6.0));
    if (i == 0) return vec3(-1.0,  0.0,  0.0); // 左
    if (i == 1) return vec3( 0.0,  0.0,  1.0); // 前
    if (i == 2) return vec3( 0.0,  1.0,  0.0); // 上
    if (i == 3) return vec3( 1.0,  0.0,  0.0); // 右
    if (i == 4) return vec3( 0.0,  0.0, -1.0); // 後
    return             vec3( 0.0, -1.0,  0.0); // 下
}

void main() {
    // 1. 座標歸一化與鏡頭方向控制
    vec2 safeRes = max(u_res.xy, vec2(1.0));
    vec2 uv = (gl_FragCoord.xy - 0.5 * safeRes) / min(safeRes.y, safeRes.x);

    // 0.0 偏視角切換，1.0 偏多視角殘影疊加
    float blendMode = smoothstep(0.382, 0.618, u_darkGlow);
    vec3 camDir = getCamDir(u_camIndex);

    float g2 = signPow(0.618, 0.0 + (u_speed - 0.5) * 0.618);
    float g1 = signPow(0.618, -1.618 - u_intensity * 0.618);
    float g3 = signPow(0.618, 1.618 + u_complexity * 0.618);

    float dist = length(uv);
    float freqMod = 0.01 * u_fps * u_bpm;
    float local_t = u_time * (1.0 + 0.146 * cos(u_time * 1.618 * PI * freqMod * dist));

    if (u_darkGlow < 0.618) {
        local_t += g1 * dist;
    } else {
        local_t -= g2 * dist;
    }

    float g4 = signPow(0.618, -2.618 - abs(uv.x) * 0.618);
    float g5 = signPow(0.618, 2.618 + dist * 0.618);

    float swing = sin(local_t) * g5;

    // 2. 視角偏轉與深度尺度（融入 u_camIndex 方向）
    float camSpread = mix(0.09, 0.0344, blendMode) * g3;
    vec2 look = (u_orient - g3) * g2 + swing + camDir.xy * camSpread;

    vec2 p = uv;
    float r = length(p) + swing;
    p.x += look.x * (r * g3) * g2;
    p.y += look.y * (r * g3) * g2;

    float angle = atan(p.y, p.x) + swing;
    float angle2 = atan(p.x, p.y) + swing;

    angle += look.x * g3 * g3 + swing;
    float depthScale = (1.0 + camDir.z * mix(0.1314, 0.0557, blendMode)) * g3;
    float depth = (g2 / sqrt(max(r * r + g3 * g3, 0.0001))) * depthScale + swing;

    p += look * (depth * g2);

    // 3. 紋理與控制參數
    float forward = depth + local_t * 2.618 + swing;
    float sides = floor(g4 + pow(max(g2, 0.0001), g1) * g4) + swing;
    float spread = g2 - (u_intensity * g3) + swing;

    float symmetryAngle = abs(angle2) + swing;
    float symmetryAngle2 = abs(angle) + swing;
    float noise = sin(angle * g2) + swing;
    float noise2 = sin(angle2 * g1) + swing;
    float stripes = sin(symmetryAngle2 * sides + noise2) * sin(forward) + swing;
    float stripes2 = sin(symmetryAngle * (sides * g2) + noise) * g3 + swing;
    float pattern = smoothstep(spread, spread + g5, stripes + stripes2) + swing;

    // 4. 色彩計算與光暈
    vec3 baseCol = mix(
        vec3(g5, g3, g2),
        vec3(g2, g5, g3),
        sin(depth * g3 + local_t) * g2 + g3
    );

    float pulse = g2 + u_volume_smooth * g2;
    vec3 finalCol = baseCol * pattern * pulse;

    float centerGlow = pow(max(g5 / max(r + g3, 0.0001), 0.0001), g2) + u_volume;
    finalCol += vec3(g3, g2, g2) * centerGlow;

    finalCol *= smoothstep(g2, g3, r);

    // 5. u_darkGlow 風格切換
    if (u_darkGlow < 0.618) {
        float luminance = dot(finalCol, vec3(g3, g2, g5)) + swing;
        float invLum = signPow(g2 - luminance, g1);
        finalCol = vec3(invLum) * vec3(g5, g2, g3);
        finalCol *= g2 + g3 * sin(gl_FragCoord.y * g1);
    }

    // 6. 跨影格疊加：u_darkGlow 越高，越傾向把多視角殘影疊在一起
    vec2 prevUv = gl_FragCoord.xy / safeRes;
    vec3 prevCol = texture2D(u_prevFrame, prevUv).rgb;
    float trailMix = mix(0.146, 0.618, blendMode);
    finalCol = mix(finalCol, max(finalCol, prevCol * 0.618), trailMix);

    gl_FragColor = vec4(finalCol, 1.0);
}