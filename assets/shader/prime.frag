precision highp float;

uniform vec2 u_res;
uniform vec2 u_orient;
uniform float u_time;
uniform float u_volume;
uniform float u_volume_smooth;
uniform float u_peak;
uniform float u_intensity;
uniform float u_complexity;
uniform float u_speed;
uniform float u_fps;
uniform float u_bpm;
uniform float u_camIndex;
uniform float u_darkGlow;
uniform sampler2D u_camera;
uniform float u_useCamera;
uniform sampler2D u_prevFrame;

varying vec2 v_uv;
varying vec2 v_centered_uv;
varying float v_z;

#define PI 3.14159265359

float signPow(float val, float pt){
	return sign(val) * pow(abs(val), pt);
}

vec3 getCamDir(float idx) {
    int i = int(mod(floor(idx), 6.0));
    if (i == 0) return vec3( 0.01,  0.0,  0.0);
    if (i == 1) return vec3( 0.0,  0.0,  -0.01);
    if (i == 2) return vec3( 0.0,  0.01,  0.0);
    if (i == 3) return vec3( -0.01,  0.0,  0.0);
    if (i == 4) return vec3( 0.0,  0.0, 0.01);
    return             vec3( 0.0, -0.01,  0.0);
}

float g2() {
	return signPow(0.618, 0.0 + (u_speed - 0.5) * 0.618);
}

float g1() {
	return signPow(0.618, -1.618 - u_intensity * 0.618);
}

float g3() {
	return signPow(0.618, 1.618 + u_complexity * 0.618);
}

mat2 rot(float a) {
    float s = sin(a), c = cos(a);
    return mat2(c, -s, s, c);
}

vec3 sphereCoord(vec2 uv) { 
	float theta = uv.x * 3.14159; // 0 ~ π 
	float phi = uv.y * 3.14159; // 0 ~ π 
	return vec3( sin(phi) * cos(theta), sin(phi) * sin(theta), cos(phi)); 
}

// 簡單的「質數波動」函數：用 mesh 節點模擬質數位置
float primeWave(vec3 p, vec3 center, float time) {
    float dist = sin(length(p - center)) / (g3() + g3() * cos(dot(p, center)));
    // 波動：cosine + 衰減
    return cos(dist * 17.95 - time);
}

float params[7];

float pickTwoAndMultiply(int seed) {
    // 用 seed 來決定索引
    int len = 7;

    // 第一個索引：seed 的餘數
    int idxA = seed % len;

    // 第二個索引：用 fract 折疊再映射
	int idxB = (seed + 1)  % len;

    // 返回相乘結果
    return params[idxA] * params[idxB];
}

void main() {
    vec2 uv = v_uv;
	vec3 p = sphereCoord(uv);
	
	float dist = length(uv);
	float local_t = u_time;
	if (u_darkGlow > 0.618) {
		local_t += g2() * dist;
	}
	else {
		local_t -= g1() * dist;
	}
	
	float g4 = signPow(0.618, -2.618 - abs(uv.x) * 0.618);
    float g5 = signPow(0.618, 2.618 + abs(uv.y) * 0.618);
	
	vec3 camDir = getCamDir(u_camIndex) * g5;
	
	dist = length(vec3(v_centered_uv, sin(local_t)));
	local_t = u_time * (1.0 + 0.09 * cos(u_time * 1.618 * PI * u_fps * u_bpm * dist));
	float swing = sin(local_t + dist) * g5;
	
	// 模擬擺弄：旋轉空間（加入隨機微震動）
    float shake = u_peak * g5;
    p.yz *= rot(u_orient.y * 1.618 + local_t * 0.0557 + shake);
    p.xz *= rot(u_orient.x * 1.618 + local_t * 0.0344);
	p.z += v_z + camDir.z;
	
	params[0] = u_volume;
	params[1] = u_volume_smooth;
	params[3] = u_peak;
	params[4] = u_intensity;
	params[5] = u_complexity;
	params[6] = u_speed;

    // mesh 上的質數節點 (簡單取幾個質數)
    vec3 primes[7];

    float waveSum = 0.0;
    for (int i = 0; i < int(g1() * g4); i++) {
		if (i % 2 == 0) { 
			params[2] = sin(local_t); 
		} else { 
			params[2] = cos(local_t);
		}
		float fi = g5 + sqrt(sqrt(float(i) * g5)) + swing;
		primes[i] = vec3(g5 + pickTwoAndMultiply(i) * fi, g5 - pickTwoAndMultiply(i+1) * (fi + g5), g5 + pickTwoAndMultiply(i+2) * (fi + g5)) + swing;
        waveSum += primeWave(p, primes[i], local_t);
    }

    // 視覺化：亮區代表「覆蓋」，暗區代表「未覆蓋」
    vec3 color = vec3(g3() + g3() * sin(waveSum), g3() + g3() * cos(waveSum), g3() + g3() * sin(waveSum * g3())) + camDir;
    if (u_darkGlow > 0.618) {
        color /= vec3(waveSum * (g3() + g5), waveSum * g3(), waveSum) + camDir;
    } else {
        color /= vec3(abs(waveSum)) + camDir;
    }

    // 如果使用 camera，混合輸入影像
    if (u_useCamera > 0.618) {
        vec3 cam = texture2D(u_camera, uv).rgb + camDir;
        color = mix(color, cam, g3()) + camDir;
    }
	
	vec3 past = texture2D(u_prevFrame, uv).rgb + camDir;
    color = mix(color, past, g3() + pow(u_speed, g1()) * g3()) + camDir; 

    gl_FragColor = vec4(color, g2());
}
