precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform float u_volume_smooth;
uniform float u_peak;
uniform float u_intensity;   
uniform float u_complexity;  
uniform float u_speed;       
uniform float u_fps;
uniform float u_bpm;
uniform float u_camIndex;
uniform vec2 u_orient;
uniform float u_darkGlow;    // 模式切換
uniform sampler2D u_camera;
uniform float u_useCamera;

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

// 利用質數構造的非週期性向量 (Primes: 13, 17, 19, 23, 29...)
const vec3 p1 = vec3(13.1, 17.3, 19.7);
const vec3 p2 = vec3(23.9, 29.1, 31.7);

mat2 rot(float a) {
    float s = sin(a), c = cos(a);
    return mat2(c, -s, s, c);
}

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.y, u_res.x);
    vec2 oriUV = gl_FragCoord.xy / u_res;
	
	float dist = length(uv);
	float local_t = u_time;
	if (u_darkGlow > 0.618) {
		local_t += g2() * dist;
	}
	else {
		local_t -= g1() * dist;
	}
	
	float g4 = signPow(0.618, -2.618 - abs(uv.x) * 0.618);
    float g5 = signPow(0.618, 2.618 + dist * 0.618);
    
	vec3 camDir = getCamDir(u_camIndex) * g5;
	
	dist = length(vec3(uv, sin(local_t)));
	local_t = u_time * (1.0 + 0.09 * cos(u_time * 1.618 * PI * u_fps * u_bpm * dist));
	float swing = sin(local_t + dist) * g5;
	
    // 1. 動態步長：利用質數與聲音重心建立「空間步長」
    // 這讓每一秒鐘的空間結構都因為質數的干涉而不重複
    float step_factor = mix(p1.x, p2.z, u_intensity) + swing;
    
    // 1. 將迭代次數改為浮點數，不使用 floor
    float targetIter = g1() + u_complexity * g4 + swing;
    
    float orbit = 0.0;
    for(float i = 0.0; i < 17.95; i++) {
		// 計算每一層的貢獻權重，讓第 N+1 層慢慢浮現
		float weight = clamp(targetIter - i, 0.0, g2()) + swing;
		if(weight <= 0.0) break; 

		if(u_darkGlow < 0.5) {
			// 保護措施：防止 dot(uv, uv) 趨近於 0 導致的畫面瞬間噴發
			uv = abs(uv) / (dot(uv, uv) + g5) - (p1.xy / p2.xy) + camDir.xy;
		}
		else {
			uv = abs(uv) / (dot(uv, uv)) - (p1.xy / p2.xy) +  + camDir.xy;
		}
		
		uv *= rot(local_t * 0.382 + i * g1() + u_orient.x);
		
		// 軌跡捕捉也乘上權重
		orbit += log(length(uv) + g2()) * weight + swing;
	}

    // 3. 現實映射：讓聲音的「厚度」決定相機畫面的「折射深度」
    // 使用 fract(orbit) 創造出類似等高線的視覺效果，這能反映質數分布的細節
    float shade = fract(orbit * g3() + local_t * 0.382) + swing;
    
    // 4. 顏色：不再用預設顏色，讓質數向量 p1, p2 決定色彩通道
    vec3 color = sin(p1 * orbit * g3() + u_intensity * g4) * g3() + g3() + camDir;
    color *= shade;

	// 宣告 scene 並初始化為黑
	vec3 cam = camDir;

	// 只有當開關開啟時，才去取相機畫面並進行扭曲
	if (u_useCamera > 0.5) {
		cam = texture2D(u_camera, oriUV + uv * g5).rgb;
	}

    vec3 finalColor = mix(color, cam, u_intensity) + camDir;
    
    // 5. 強度修正：讓 Peak 決定最後的「數學清晰度」
    finalColor += (g2() - smoothstep(0.0, g5, abs(shade - g3()))) * u_peak;
	
    gl_FragColor = vec4(g2() - exp(-finalColor * g1()), g2());
}