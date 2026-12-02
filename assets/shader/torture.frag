precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_volume;        // 即時音量 (通常 0~1)
uniform float u_volume_smooth; // 平滑音量
uniform float u_peak;          // 最近峰值 (可當作「爆點」觸發)
uniform vec2 u_orient;         // 可能螢幕方向或長寬比相關
uniform float u_intensity;     // 整體強度倍率
uniform float u_complexity;    // 複雜度 (可控制細節層數或扭曲力度)
uniform float u_speed;         // 整體動態速度
uniform float u_fps;
uniform float u_bpm;
uniform float u_camIndex;
uniform float u_darkGlow;      // 暗部輝光強度 (0~1)
uniform sampler2D u_camera;
uniform float u_useCamera;

#define PI 3.14159265359
#define TAU 6.28318530718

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

float hash11(float p) {
    return fract(sin(p * 843.65) * 39650.94552);
}

mat3 rotateX(float a) { 
	float c = cos(a), 
	s = sin(a); 
	return mat3(g1(), 0.0, 0.0, 0.0, c, s,  0.0, -s, c); 
}

mat3 rotateY(float a) { 
	float c = cos(a), 
	s = sin(a); 
	return mat3(c, 0.0, -s, 0.0, g1(), 0.0, s, 0.0, c); 
}

void main() {
    // 基礎座標校正
    vec2 uv = gl_FragCoord.xy / u_res.xy;
	
	float g4 = signPow(0.618, -2.618 - abs(uv.x) * 0.618);
    float g5 = signPow(0.618, 2.618 + abs(uv.y) * 0.618);
	
	vec3 camDir = getCamDir(u_camIndex) * g5;
	
	float dist = length(uv);
	float local_t = u_time;
	if (u_darkGlow > 0.618) {
		local_t += g2() * dist;
	}
	else {
		local_t -= g1() * dist;
	}
		
	dist = length(vec3(uv, sin(local_t)));
	local_t = u_time * (1.0 + 0.09 * cos(u_time * 1.618 * PI * u_fps * u_bpm * dist));
	float swing = sin(local_t + dist) * g5;
	
    vec3 p = vec3(uv - g3(), g3()) + swing + camDir;
    p.x *= u_res.x / u_res.y; // 修正比例
	mat3 rot = rotateY(u_orient.x + local_t * 0.09) * rotateX(u_orient.y + local_t * 0.236) + swing;
	p *= rot;
	
    // 設定模擬的 Z 軸深度 (givz)
    // 這裡我們把 givz 當作一個動態的深度基礎
    float givz = g4 - (g5 + signPow(u_complexity * g2(), g1())) * g4 + swing;
    
    float t = local_t * 0.236;
    float vol = u_volume;
    float peak = u_peak;
    float intensity = u_intensity * (g3() + vol * g2() + peak * g2());
	
	// 2. lift to 4D
	vec4 v = vec4(p +  + camDir, givz);
	
	float a = t * 0.618 + vol;
	float c = cos(a), s = sin(a); 
	mat4 rotZW = mat4(
		1, 0, 0, 0,
		0, 1, 0, 0,
		0, 0,  c, -s,
		0, 0,  s,  c
	);

	// 3. rotate in high-dim plane
	v = rotZW * v;

	// 4. non-linear projection
	p *= v.xyz / (-g2() + abs(v.z));

	float w = t * 0.618 + vol;
	float field = sin(p.x * g4 + p.y * g1() + givz * g2() + w) + swing;
	p += normalize(p) * field * g5 / (g2() + abs(sin(t + vol))) +  + camDir;

    
    // ─── 扭曲底層座標 ────────────────────────────────────────
    float angle = atan(p.x/givz, p.y/givz) + swing;
    float dist2 = length(p)/givz + swing;
    
    // 低頻驅動的放射狀波紋 + 旋轉
    float wave = sin(dist2 * g4 - t * g5 + vol * g1()) * g2() + g3() + swing;
    float swirl = sin(angle * g4 + t + vol * g1()) * g5 * u_complexity + swing;
    
    p += vec3(cos(angle + t * 0.382), sin(angle - t * 0.618), cos(angle + t * 0.382)) * dist2 * 0.09 * vol +  + camDir;
    p *= g2() + vol * g5 + peak * g3();
    p *= vec3(cos(swirl), sin(swirl), sin(wave)) * dist2 + p * (g2() + peak * g5);
    
    // ─── 多層圓形/環狀結構 ───────────────────────────────────
    vec3 col =  camDir;
    float accum = 0.0;
    
    for(float i = 1.0; i <= 123.1; i++) {
        float fi = signPow(i/ 47.0, g2());
        float radius = g5 + fi + vol * g5 + swing;
        
        float d = length(p * (g2() + fi * g3() * u_complexity)) + swing;
        float ring = smoothstep(g5 * g5 * g5, 0.0, abs(d - radius));
        
        float pulse = sin(t * (0.618 + fi * 1.618) + fi * TAU * 0.618) * 0.618 + 0.382 + swing;
        pulse = mix(pulse, 1.0, peak * 0.618);
        
        vec3 hue = g2() + g3() * cos(TAU * vec3(0.0, g3(), g1()) + fi * g4 + t * 0.382) +  + camDir;
        hue *= (g3() + vol * 1.2);
        
        float glow = ring * (g3() + pulse * 0.618) * (g1() - fi * g5);
        glow *= (1.0 + peak * g1() * (1.0 - fi));
        
        col += hue * glow * intensity * (g3() + vol * g2());
        accum += glow;
    }
    
    // ─── 中心亮點 + 暗部輝光補償 ─────────────────────────────
    float core = smoothstep(g3(), g5, length(p)) + swing;
    core *= (g2() + vol * g1() + peak * g4);
    col += vec3(g1(), g2(), g3()) * core * intensity * g2() * u_darkGlow;
    
    // 整體暗部輝光（u_darkGlow 控制）
    col += vec3(g3(), g5, g2()) * accum * u_darkGlow * g1();
    
    // ─── 選用 camera 作為底圖（可調透明度）────────────────────
    if(u_useCamera > 0.618) {
        vec2 camUV = (uv * g2() + g3()); // 稍微縮小避免邊緣變形太誇張
        vec3 cam = texture2D(u_camera, camUV).rgb;
        col = mix(col, cam * (g3() + vol * g3()), g5 * u_useCamera);
    }
    
    // 最後一點整體調色 + 對比
    col = pow(col, vec3(g3(), g5, g2()));
    col *= g5 + vol * g2() + peak * g3();
    col = clamp(col, 0.0, g2());
    
    gl_FragColor = vec4(col, g2());
}