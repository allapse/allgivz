
class MapSlider extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
    }

    connectedCallback() {
        this.render();
    }

    render() {
		this.shadowRoot.innerHTML = `
			<style>
				.control-group { margin-bottom: 20px; }
				
				label { 
					font-size: 9px; display: block; margin-bottom: 8px; 
					text-transform: uppercase; color: #999; 
					letter-spacing: 1px;
				}

				input[type=range] { -webkit-appearance: none; width: 142px; background: transparent; mix-blend-mode: difference !important;}
				input[type=range]:focus { outline: none; }
				input[type=range]::-webkit-slider-runnable-track { width: 100%; height: 1px; background: #999; }

				input[type=range]::-webkit-slider-thumb {
					-webkit-appearance: none; 
					height: 15px; width: 15px; 
					margin-top: -6.5px;
					border-radius: 5px;
					border: 1px solid #999;
					
					background: rgb(
						calc(128 + var(--flash) * 175), 
						calc(128 + var(--flash) * 175), 
						calc(128 + var(--flash) * 175)
					);
				}
				
				/* 讓軌道能顯示 Peak 區間 */
				input[type=range]::-webkit-slider-runnable-track {
					width: 100%; height: 1px;
					background: linear-gradient(to right, 
						rgba(51,51,51, 1) 0%, 
						rgba(255,255,255, 1) calc(var(--peak, 0) * 100%), 
						#555 calc(var(--peak, 0) * 100%), 
						#555 100%);
						will-change: mix-blend-mode;
						transform: translateZ(0);
				}
			</style>
			<div class="control-group" id="group" style="--flash: 0;">
				<label>${this.getAttribute('label') || ''}</label>
				<input type="range" id="inner-input" 
					min="${this.getAttribute('min') || 0}" 
					max="${this.getAttribute('max') || 1}" 
					step="${this.getAttribute('step') || 0.01}" 
					value="${this.getAttribute('value') || 0.5}">
			</div>
		`;
	}

	// 供外部 JS 每幀調用
	flash(value) {
		this.shadowRoot.getElementById('group').style.setProperty('--flash', value);
	}

    // 關鍵接口：讓 AudioMap 可以透過 customEl.input 抓到裡面的滑桿
    get input() {
        return this.shadowRoot.getElementById('inner-input');
    }
}

// 註冊組件
if (!customElements.get('map-slider')) {
    customElements.define('map-slider', MapSlider);
}

class AudioMap {
    constructor() {
		this.root = null;
		this.audio = null;
		this.source = null;
		this.analyser = null;
		this.splitter = null;
		this.analyserLeft = null;
		this.analyserRight = null;
		this.audioContext = null;
		this.panner = null;
		this.dataArray = null;
		this.leftData = null;
		this.rightData = null;
		this.fxFilter = null;
		this.compressor = null;
		this.synthDelay = null;
		this.iirFilter = null;
		// 在 constructor 裡先建好這三個閥門
		this.distDriveGain = null; // 破音強度
		this.waveShaper = null;
		this.reverbNode = null;
		this.wetReverbGain = null; // 混響強度
		this.mainGain = null;      // 總音量
		this.eqList = null;
		this.material = null;
		this.currentMesh = null;
		
		const params = {
			// 必須使用 Mipmap 濾鏡，否則 textureLod 會讀不到數據
			minFilter: THREE.LinearMipmapLinearFilter, 
			magFilter: THREE.LinearFilter,
			format: THREE.RGBAFormat,
			generateMipmaps: true // 開啟自動生成
		};
		// 1. 建立兩個緩衝區 (像兩面鏡子互相對照)
		this.targetA = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, params);
		this.targetB = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, params);
		this.params = { intensity: 0.0, speed: 0.0, complexity: 0.0, left: 0.0, right: 0.0};
		this.iirParams = {
			intensity: this.params.intensity,
			complexity: this.params.complexity,
			speed: this.params.speed,
			volume: 0,
			peak: 0,
			volume_smooth: 0
		};
		this.feedback = null;
		this.feedbackMode = false;
		
		this.orient = { x: 0.0, y: 0.0 };
		this.isGyroLocked = true;
		this.lockGyro = null;
		
		this.audioMappings = [];
		this.smoothedVolume = null;
		this.lastVolume = null;
		
		// BPM 鎖定邏輯相關變數
		this.isBPMLocked = false;
		this.lockedInterval = 1000; // 預設 60 BPM (1000ms)
		this.lastFlashTime = 0;
		this.beatValue = 0;
		this.beatHistory = []; // 用來紀錄前幾拍的間隔
		
		this.darkGlowMode = false;
		this.uea = new UEA();
		this.ueaMode = false;
		this.dieLock = false;
		this.uiHide = false;
		this.idleTimer = null;
		this.musicSelect = null;
		this.fileInput = null;
		this.urlInput = null;
		this.shaderSelect = null;
		this.shaderQueue = [];
		this.currentShaderIndex = 0;
		
		this.volBar = null;
		this.lBar = null;
		this.rBar = null;
		this.peakBar = null;
		this.fpsLabel = null;
		this.fftlvLabel = null;
		this.ariLabel = null;
		this.effectsLv = 5;
		this.ariEnable = true;
		
		this.eqSelect = null;
		this.eqQueue = [];
		this.currentEQIndex = 0;
		
		this.advMode = false;
		this.fsSelect = null;
		this.elvSelect = null;
		this.verSelect = null;
		this.verPath = "LATEST";
		
		this.cameraManager = null;
		this.useCamera = null;
		this.canCam = false;
		
		this.positions = {
			up:    [0, -1],
			down:  [0, 1],
			left:  [-Math.sqrt(3), 0],
			right:  [Math.sqrt(3), 0]
		};
		this.moveList=[];
		
		this.timeAnchor = 0;
		this.l = false;
		
		this.zOrder = ['intensity', 'speed', 'complexity'];
		
		this.CUBE_PERMS = [
			['low',  'mid',  'high'],
			['low',  'high', 'mid'],
			['mid',  'low',  'high'],
			['mid',  'high', 'low'],
			['high', 'low',  'mid'],
			['high', 'mid',  'low'],
		];
		this.magicCube = [1,1,1,1,1,1];
		this._cubeBands = { 'intensity': null, 'speed': null, 'complexity': null };
	}
	
	async buildMainUI(overlayText, linkText, url, audioPath) {
		// 1. 建立一個唯一的根容器
		const rootId = 'allgivz-ui';
		this.root = document.getElementById(rootId);
		if (!this.root) {
			this.root = document.createElement('div');
			this.root.id = rootId;
			document.body.prepend(this.root); // 或是 appendChild
		}

		// 2. 使用更安全的 CSS 寫法 (限制在 root 內)
		this.root.innerHTML = `
			<style>
				#${rootId} {
					/* 這裡放原本寫在 body 的全域設定，但限制在 root 內 */
					font-family: ui-monospace, Consolas, "Microsoft JhengHei", monospace;
					-webkit-font-smoothing: antialiased;
					-moz-osx-font-smoothing: grayscale;
					touch-action: manipulation;
					-webkit-touch-callout: none;
					-webkit-user-select: none;
					user-select: none;
					-webkit-overflow-scrolling: touch;
				}

				#${rootId} #container {
					position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
					z-index: 1; pointer-events: none; /* 讓 container 穿透，看需求調整 */
					touch-action: none;
				}

				#${rootId} #overlay {
					position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
					text-align: center; color: #999; cursor: pointer; z-index: 100;
					padding: 30px; border: 0px solid #000; transition: 0.4s; letter-spacing: 4px; font-size: 12px;
					background: rgba(0, 0, 0, 0.6);
					overflow: hidden; display: flex; align-items: center; justify-content: center;
				}
				#${rootId} #overlay:hover { background: rgba(0, 0, 0, 0.7); color: #fff; }
				
				/* 這是「外圍發光層」 */
				#${rootId} #overlay::before {
					content: '';
					position: absolute;
					/* 關鍵：設定寬高，並確保它比 overlay 大，光暈才明顯 */
					top: -50%;
					left: -50%;
					width: 200%;
					height: 200%;
					
					/* 旋轉的漸層：這裡用稍微亮一點的灰白，模擬幽光 */
					background: conic-gradient(
						from 0deg,
						transparent 0%,
						rgba(0, 0, 0, 1.0) 15%, /* 這是流光的中心點 */
						transparent 40%
					);
					
					/* 【關鍵】大幅度模糊，讓它看起來是「暈」出來的，而不是一條線 */
					filter: blur(30px);
					
					/* 執行旋轉動畫 */
					animation: rotate-glow 6s linear infinite;
					
					/* 放在 overlay 背景的下方 */
					z-index: -1;
					border-radius: 50%; 
				}

				@keyframes rotate-glow {
					from { transform: rotate(0deg); }
					to { transform: rotate(360deg); }
				}

				#${rootId} #ui-layer {
					position: fixed; top: 50%; left: 50%;
					z-index: 1100; pointer-events: auto; touch-action: auto;
					opacity: 0; transform: translate(-50%, -50%) scale(0.9); filter: blur(10px);
					mix-blend-mode: difference;
				}
				
				#${rootId} #ui-layer.show {
					opacity: 1;
					transform: translate(-50%, -50%) scale(1);
					filter: blur(0px);
					transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1); /* 帶點彈性的曲線 */
				}
				
				#${rootId} #ui-layer.hide {
					opacity: 0;
					transform: translate(50%, 50%) scale(0.9);
					filter: blur(10px);
					transition: all 0.6s cubic-bezier(0.34, 1.56, 0.64, 1); /* 帶點彈性的曲線 */
				}
				
				#link, #lockGyro, #useCamera{
					transition: all 0.3s;
					mix-blend-mode: difference;
				}
				
				/* width */
				::-webkit-scrollbar {
					width: 3px;
				}

				/* Track */
				::-webkit-scrollbar-track {
					background: #555;
					border: 1px solid transparent;
					background-clip: content-box;
				}

				/* Handle */
				::-webkit-scrollbar-thumb {
					border: 1px solid #999;
					background: #aaa;
				}

				/* Handle on hover */
				::-webkit-scrollbar-thumb:hover {
					background: transparent;
				}
			</style>
			
			<div id="container"></div>
			<div id="overlay" style="white-space: pre;">${overlayText}</div>
			<div id="ui-layer" style="display: none;"></div>
			<div id="useCamera" style="position:fixed; top:20px; left:20px; z-index:1200; cursor:pointer; color:#999; font-size:10px; display: none;">CAMERA</div>
			<div id="lockGyro" style="position:fixed; top:20px; right:20px; z-index:1200; cursor:pointer; color:#fff; font-size:10px; display: none;">LOCK GYRO</div>
			<div id="link" style="position:fixed; bottom:20px; left:20px; z-index:1200; cursor:pointer; color:#999; font-size:10px;">${linkText}</div>
		`;

		// 3. 邏輯綁定 (改用 root.querySelector 避免抓錯人)
		this.overlay = this.root.querySelector('#overlay');
		const uiLayer = document.getElementById('ui-layer');
		this.overlay.addEventListener('click', async () => {
			try {
				// 啟動邏輯...
				await Promise.allSettled([
					this.initGyro({ range: 20 }, (data) => {
						this.orient.x = data.x * 1.618;
						this.orient.y = data.y * 1.618;
						
						
						if(this.panner){
							const t = this.audioContext.currentTime;
							const factor = 10.0;
							// 左右
							this.panner.positionX.setTargetAtTime(this.orient.x * factor, t, 0.1459);

							// 上下（可選）
							this.panner.positionY.setTargetAtTime(this.orient.y * factor, t, 0.1459);

							// 前後：固定在聽者前方一點點
							this.panner.positionZ.setTargetAtTime(this.orient.y * factor * 1.618, t, 0.1459);
						}
					}),
					this.initAudio(audioPath)
				]);
				
				// UI 與 陀螺儀 (保持不變)
				//document.querySelector('#linec').classList.toggle('move-center');
				this.overlay.style.display = 'none';
				const uiElements = ['ui-layer', 'mode-hint', 'feedback-hint', 'uea-hint', 'die-hint', 'link', 'lockGyro', 'useCamera', 'hideUI', 'linec'];
				uiElements.filter(id => !(id === 'useCamera' && !this.canCam)).forEach(id => {
					const el = document.getElementById(id);
					if (el) el.style.display = 'block';
				});
				
				// 1. 先把 display 設回 auto/block (這時它是透明的)
				uiLayer.style.display = 'block';

				// 2. 稍微延遲一點點 (讓瀏覽器反應過來)，然後加上動畫 Class
				requestAnimationFrame(() => {
					// 第二層：確保在下一幀才加上 class，從而觸發 transition
					requestAnimationFrame(() => {
						uiLayer.classList.add('show');
					});
				});
				
			} catch (e) {
				console.error("啟動失敗", e);
			}
		});

		const link = this.root.querySelector('#link');
		link.addEventListener('click', () => {
			window.location.assign(url)
		});
		
		this.lockGyro = this.root.querySelector('#lockGyro');
		this.lockGyro.addEventListener('click', async () => {
			await this.unlockGyro();
		});
		
		this.useCamera = this.root.querySelector('#useCamera');
		this.useCamera.addEventListener('click', async () => {
			this.highlight('line1');
			if(!this.cameraManager) this.cameraManager = new CameraManager();
			
			const isActive = await this.cameraManager.toggleCamera();
			this.useCamera.style.color = isActive ? "#fff" : "#999";
			
			// 直接更新值，不需判斷 if(!this.material.uniforms.u_camera)
			if (isActive) {
				// 更新為 VideoTexture
				this.material.uniforms.u_camera.value = new THREE.VideoTexture(this.cameraManager.video);
				this.material.uniforms.u_useCamera.value = 1.0;
			} else {
				this.material.uniforms.u_useCamera.value = 0.0;
			}
			
			this.material.needsUpdate = true;
		});
		
		document.addEventListener("visibilitychange", () => {
			if (document.hidden) {
				//console.log("進入虛空：暫停計算與鏡頭");
				// 暫停鏡頭以省電
				if (this.cameraManager && this.cameraManager.isCameraActive) {
					this.cameraManager.stop(); 
				}
				
				if(this.audioContext){
					// 也可以暫停音訊
					this.audioContext.suspend();
				}
				
			} else {
				//console.log("重回現實：恢復對齊");
				if(this.audioContext) this.audioContext.resume();
				// 這裡可以選擇不自動重開鏡頭，保護隱私也省電
				if (this.userWantsCamera) {
					this.cameraManager.toggleCamera();
				}
			}
		});
	}
	
	highlight(id){
		document.getElementById(id).classList.add('highlight');
		setTimeout(() => {
		  document.getElementById(id).classList.remove('highlight');
		}, 300);
	}
	
	moveLinec(active) {
		if(!this.uiHide) return;
		
		let x = 0, y = 0;
		const linec = document.getElementById('linec');
		if(active){
			if(active.length > 0){
				active.forEach(dir => {
				x += this.positions[dir][0];
				y += this.positions[dir][1];
				});
				x /= active.length;
				y /= active.length;
			} else {
				x += this.positions.right[0];
			}
			linec.style.position = 'absolute'; // 確保可以定位
			linec.style.left = `${x*50}px`;
			linec.style.top = `${y*50}px`;
		} else {
			linec.style.left = `0px`;
			linec.style.top = `0px`;
		}
	}

	
	async unlockGyro(){
		// 切換布林值狀態
		this.isGyroLocked = !this.isGyroLocked;

		// 根據狀態切換顏色
		// 鎖定時（true）顯示灰色 #999，解鎖時（false）顯示白色 #fff
		if(this.lockGyro) this.lockGyro.style.color = this.isGyroLocked ? "#fff" : "#999";
		//console.log(`Gyro locked: ${this.isGyroLocked}`);
		
		this.highlight('line2');
	}

    async buildUI(containerId, configs, jsonPath, canSelectView = false) {
        const container = document.getElementById(containerId);
		
        if (!container) return;
		
		if(!configs)
			configs = [
				{ id: 'ui-intensity', key: 'intensity', label: 'Distortion', min: 0, max: 1, step: 0.01 },
				{ id: 'ui-speed', key: 'speed', label: 'Evolution', min: 0, max: 1, step: 0.01 },
				{ id: 'ui-complexity', key: 'complexity', label: 'Complexity', min: 0, max: 1, step: 0.01 },
			];

        // 動態生成 HTML
        let slidersHtml = configs.map(cfg => `
            <map-slider 
                id="${cfg.id}" 
                label="${cfg.label}" 
                min="${cfg.min}" 
                max="${cfg.max}" 
                step="${cfg.step}" 
                value="${this.params[cfg.key]}">
            </map-slider>
        `).join('');
		
		// 讀取音樂清單 JSON
		let musicList = [];
		try {
			const response = await fetch('assets/audio/list.json?t='+Date.now());
			musicList = await response.json();
		} catch (e) {
			console.error("讀取音樂清單失敗:", e);
			// 備用方案
			//musicList = [{ name: "預設音樂", path: "./music/default.mp3" }];
		}
		
		let optionsHtml = musicList.map(m => 
			`<option value="${m.path}">${m.name}</option>`
		).join('');
		
		this.fragList = [];
		try {
			const response = await fetch('assets/shader/list.json?t='+Date.now());
			this.fragList = await response.json();
		} catch (e) {
			console.error("讀取視覺清單失敗:", e);
			// 備用方案
			//fragList = [{ name: "預設視覺", path: "./shader/default.frag" }];
		}
		
		let shadersHtml = this.fragList.map(m => {
			const displayName = m.canCam ? `${m.name} (CAM)` : m.name;
			
			return `<option value="${m.path}">${displayName}</option>`;
		}).join('');
		
		try {
			const response = await fetch('assets/audio/eq.json?t='+Date.now());
			this.eqList = await response.json();
		} catch (e) {
			console.error("讀取視覺清單失敗:", e);
		}
		
		let eqHtml = this.eqList.map((preset, index) => 
			`<option value="${index}">${preset.name}</option>`
		).join('');
		
		container.innerHTML = `
			<style>
				.pro-audio-rack {
					display: flex;
					align-items: stretch;
					background: transparent;
				}
				.main-vu-side {
					display: flex;
					flex-direction: column;
					align-items: center;
					min-width: 10px; /* 給予足夠寬度容納文字標籤 */
					flex-shrink: 0;   /* 強制不許縮小 */
					gap: 1px;
				}
				.vertical-large {
					height: 90%;
					width: 5px;
					background: #555;
					position: relative;
				}
				.vertical-small {
					height: 90%;
					width: 3px;
					background: #555;
					position: relative;
				}
				.sliders-center {
					display: flex;
					flex-direction: column;
					justify-content: space-between;
				}
				/* 這裡記得把 MapSlider 內部的 vu-meter 樣式刪掉或設為 display:none */
				
				/* 放在你的 <style> 標籤內 */
				#main-vol-bar, #main-peak-bar, #main-l-bar, #main-r-bar {
					width: 100%;
					background: linear-gradient(to top, 
						rgba(255, 255, 255, 0.0) 0%,
						rgba(255, 255, 255, 0.30) 50%,						
						rgba(255, 255, 255, 1.0) 100%
					);
					position: absolute;
					bottom: 0;
					left: 0;
					/* 初始高度為 0 */
					height: 100%;			
					/* 如果想要絲滑一點，可以加極短的過渡 */
					transform-origin: bottom;
				}
				
				.side-label-bottom {
					width: 18px;
					font-size: 9px;
					color: #999;
					letter-spacing: 1.0px;
					text-align: center;
					text-transform: uppercase;
					/* 讓文字水平顯示 */
					white-space: nowrap; 
				}
				
				.info-labels { 
					font-size: 9px; display: block; margin-bottom: 8px; 
					text-transform: uppercase; color: #999; 
					letter-spacing: 1px;
					text-align: center;
					display: flex;
					justify-content: center;
					align-items: stretch;
					background: transparent;
				}
			</style>
			<div class="pro-audio-rack">
				<div class="main-vu-side">
					<div class="vu-meter vertical-large">
						<div class="vu-bar" id="main-vol-bar" style="transition: transform 0.3s ease-out;"></div>
					</div>
					<div class="side-label-bottom">VOL</div>
				</div>
			
				<div class="main-vu-side">
					<div class="vu-meter vertical-small">
						<div class="vu-bar" id="main-l-bar" style="transition: transform 0.3s ease-out;"></div>
					</div>
					<div class="side-label-bottom"> L</div>
				</div>

				<div class="sliders-stack">
					${slidersHtml}
					<div class="info-labels">
						<div class="fps-group">
							<Label class="fps-label">FPS</Label>
							<Label id="fps-value-label">00</Label>
							<Label id="fps-split-1">/</Label>
							<Label class="fftlv-label">FFT</Label>
							<Label id="fftlv-value-label">4</Label>
							<Label id="fps-split-2">/</Label>
							<Label class="ari-label">ARI</Label>
							<Label id="ari-value-label">04</Label>
						</div>
					</div>
				</div>
				
				<div class="main-vu-side">
					<div class="vu-meter vertical-small">
						<div class="vu-bar" id="main-r-bar" style="transition: transform 0.3s ease-out;"></div>
					</div>
					<div class="side-label-bottom">R </div>
				</div>

				<div class="main-vu-side">
					<div class="vu-meter vertical-large">
						<div id="main-peak-bar" style="transition: transform 0.1s ease-out;"></div>
					</div>
					<div class="side-label-bottom">PEAK</div>
				</div>
			</div>
			<div style="overflow-y: auto; overflow-x:hidden; height:120px; width: 220px; padding-right:6px; margin-top: 10px;">
				<style>
					.music-group { margin-top: 10px; position: relative; }
					.music-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px; 
					}
					.music-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none; }
					.music-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div class="music-group">
					<select id="music-select" class="music-select">
						<option value="" disabled selected>INPUT</option>
						${optionsHtml}
					</select>
					<input type="file" id="fileInput" accept="audio/mp3,audio/m4a,audio/wav,audio/flac,audio/aiff,audio/*" style="display:none; width: 100%;">
					<input type="text" id="urlInput" placeholder="Enter stream URL" style="display:none;">
				</div>
				<style>
					.shader-group { margin-top: 20px; position: relative; display: ${canSelectView ? 'block' : 'none'};}
					.shader-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px; 
					}
					.shader-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none; }
					.shader-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div class="shader-group">
					<select id="shader-select" class="shader-select">
						<option value="" disabled selected>VISUALIZER</option>
						${shadersHtml}
					</select>
				</div>
				<style>
					.eq-group { margin-top: 20px; position: relative; }
					.eq-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px; 
					}
					.eq-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none; }
					.eq-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div class="eq-group">
					<select id="eq-select" class="eq-select">
						<option value="" disabled selected>EQUALIZER</option>
						${eqHtml}
					</select>
				</div>
				<style>
					#fs-group { margin-top: 20px; position: relative; display: none; }
					#fs-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px;
					}
					#fs-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none; }
					#fs-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div id="fs-group">
					<select id="fs-select">
						<option value="" disabled selected>FFT SIZE</option>
						<option value=256>256</option>
						<option value=512>512</option>
						<option value=1024>1024</option>
						<option value=2048>2048</option>
						<option value=4096>4096</option>
						<option value=8192>8192</option>
						<option value=16384>16384</option>
						<option value=32768>32768</option>
					</select>
				</div>
				<style>
					#elv-group { margin-top: 20px; position: relative; display: none; }
					#elv-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px;
					}
					#elv-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none;}
					#elv-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div id="elv-group">
					<select id="elv-select">
						<option value="" disabled selected>FX LV</option>
						<option value="5">5</option>
						<option value="4">4</option>
						<option value="3">3</option>
						<option value="2">2</option>
						<option value="1">1</option>
					</select>
				</div>
				<style>
					#ari-group { margin-top: 20px; position: relative; display: none; }
					#ari-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px;
					}
					#ari-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none;}
					#ari-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div id="ari-group">
					<select id="ari-select">
						<option value="" disabled selected>ARI</option>
						<option value="ON">ON</option>
						<option value="OFF">OFF</option>
					</select>
				</div>
				<style>
					#ver-group { margin-top: 20px; position: relative; display: none; }
					#ver-select {
						width: 100%; background: transparent; color: #999;
						border: none; border-bottom: 1px solid #999;
						font-size: 9px; outline: none; letter-spacing: 1px;
						-webkit-appearance: none; padding: 0px; cursor: pointer;
						 margin-left: 2px;
					}
					#ver-group::after { content: '▼'; font-size: 8px; color: #999; position: absolute; right: 0; bottom: 8px; pointer-events: none;}
					#ver-select option { font-size: 9px; background: #000; color: #999;}
				</style>
				<div id="ver-group">
					<select id="ver-select">
						<option value="" disabled selected>VER</option>
						<option value="LATEST">LATEST</option>
						<option value="1">1</option>
					</select>
				</div>
			</div>
			<div class="info-labels" style="margin-top: 10px;">
				<Label id="adv-label">▼</Label>
			</div>
		`;
		
		const gyroUI = document.createElement('div');
		gyroUI.id = 'gyro-debug-ui';
		gyroUI.innerHTML = `
			<style>
				#gyro-debug-ui {
					position: fixed; top: 0; left: 0; width: 100%; height: 100%;
					pointer-events: none; z-index: 9999;
					mix-blend-mode: difference;
				}
			
				.gyro-indicator {
					position: absolute; background: transparent;
					display: none;  color: #999; padding: 5px; font-weight: bold;
					pointer-events: auto; cursor:pointer;
				}
				#gyro-up    { top: 13px; left: 50%; transform: translateX(-50%); }
				#gyro-down  { bottom: 13px; left: 50%; transform: translateX(-50%); }
				#gyro-left  { left: 13px; top: 60%; transform: translateY(-50%); }
				#gyro-right { right: 13px; top: 60%; transform: translateY(-50%); }
				
				#mode-hint, #feedback-hint {
					position: absolute; transform: translateX(-50%); font-size: 9px; color: #999;
					letter-spacing: 1px; pointer-events: auto; display: none; z-index: 1200; cursor:pointer;
				}
				
				#uea-hint, #die-hint {
					position: absolute; font-size: 9px; color: #999;
					letter-spacing: 1px; pointer-events: auto; display: none; z-index: 1200; cursor:pointer;
				}
				
				#linec {
					position: relative;
					width: 100%;
					height: 100%;
					pointer-events: none; 
					mix-blend-mode: difference;
				}

				/* 每個角落的 div 都要有固定寬高 */
				#line1, #line2, #line3, #line4 {
					position: absolute;
					width: 3%;
					height: 3%;
					transition: all 0.3s ease; /* 平滑移動 */
				}
				
				#line1 { top: 10%; left: 12%; background: linear-gradient(to right top, transparent 48%, #000 48%, #666 52%, transparent 52%);}
				#line2 { top: 10%; right: 12%; background: linear-gradient(to left top, transparent 48%, #000 48%, #666 52%, transparent 52%);}
				#line3 { bottom: 10%; left: 12%; background: linear-gradient(to right bottom, transparent 48%, #000 48%, #666 52%, transparent 52%);}
				#line4 { bottom: 10%; right: 12%; background: linear-gradient(to left bottom, transparent 48%, #000 48%, #666 52%, transparent 52%);}
				
				/* 加上 .move-center class 時，四個角落往中心移動 */
				#linec.move-center #line1 { top: 46%; left: 46%; }
				#linec.move-center #line2 { top: 46%; right: 46%; }
				#linec.move-center #line3 { bottom: 46%; left: 46%; }
				#linec.move-center #line4 { bottom: 46%; right: 46%; }
				.highlight { filter: brightness(7); }
				
				@keyframes spin-once {
					0%   { transform: rotate(0deg); }
					50%  { transform: rotate(360deg); }
					100% { transform: rotate(0deg); }
				}
				#linec.spin-once {
					animation: spin-once 0.42s linear forwards;
				}

			</style>
			<div id="indicators" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%;">
				<div id="gyro-up" class="gyro-indicator">+</div>
				<div id="gyro-down" class="gyro-indicator">+</div>
				<div id="gyro-left" class="gyro-indicator">+</div>
				<div id="gyro-right" class="gyro-indicator">+</div>
			</div>
			
			<div id="linec" style="display: none;">
				<div id="line1"></div>
				<div id="line2"></div>
				<div id="line3"></div>
				<div id="line4"></div>
			</div>

			<div id="feedback-hint" style="top: 10%; left: 50%; display: none; cursor: pointer; transition: all 0.3s; white-space: pre;">ACTIVE FEEDBACK</div>
			<div id="mode-hint" style="bottom: 10%; left: 50%; display: none; cursor: pointer; transition: all 0.3s; white-space: pre;"> TAP TO GLOW</div>
			<div id="uea-hint" style="top: 45%; left: 12%; display: none; cursor: pointer; transition: all 0.3s; white-space: pre; translateX(-50%);">UEA</div>
			<div id="die-hint" style="top: 45%; right: 12%; display: none; cursor: pointer; transition: all 0.3s; white-space: pre; translateX(-50%);">DIE</div>
			<div id="hideUI" style="position: absolute; bottom: 20px; right: 20px; z-index:1200; pointer-events: auto; cursor:pointer; color:#999; font-size:10px; display: none;">HIDE UI</div>
		`;
		
		if(this.root)
			this.root.appendChild(gyroUI);
		else
			document.body.appendChild(gyroUI);

        // 定義綁定邏輯的函式
		const bindLogic = () => {
			this.audioMappings = configs.map(cfg => {
				const customEl = document.getElementById(cfg.id);
				// 關鍵：如果組件還沒準備好，customEl.input 會是 undefined
				const el = customEl ? customEl.input : null;

				if (!el) return null; // 這一輪沒抓到，先回傳 null

				el.addEventListener('mousedown', () => el.dataset.isDragging = "true");
				el.addEventListener('touchstart', () => el.dataset.isDragging = "true");
				window.addEventListener('mouseup', () => el.dataset.isDragging = "false");
				window.addEventListener('touchend', () => el.dataset.isDragging = "false");

				el.oninput = (e) => {
					this.params[cfg.key] = parseFloat(e.target.value);
				};

				return { ...cfg, el, peak: 0.1 };
			}).filter(m => m !== null);

			// 監聽事件
			['click', 'touchend'].forEach(eventType => {
				window.addEventListener(eventType, (e) => {
					// 攔截邏輯
					if (this.overlay && this.overlay.style.display !== 'none') return;
					if (e.target.closest('#ui-layer') || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
					if (e.target.id === 'overlay' || e.target.closest('#link') || e.target.closest('#lockGyro') 
						|| e.target.closest('#useCamera') || e.target.closest('#hideUI') || e.target.id.startsWith('gyro-')) return;

					// --- 獲取 Y 座標 ---
					const clientX = eventType === 'touchend' ? e.changedTouches[0].clientX : e.clientX;
					const clientY = eventType === 'touchend' ? e.changedTouches[0].clientY : e.clientY;
					const screenWidth = window.innerWidth;
					const screenHeight = window.innerHeight;
					
					const centerX = screenWidth / 2;
					const centerY = screenHeight / 2;

					const dx = clientX - centerX;
					const dy = clientY - centerY;

					if (dy > dx && dy > -dx) {
						this.toggleDarkGlow(); // 下
					} else if (dy < dx && dy < -dx) {
						this.toggleAudioFeedbackControl(); // 上
					} else if (dy > dx && dy < -dx) {
						this.toggleUEA(); // 左
					} else {
						this.toggleDIE(); // 右
					}
					
					// 手機版防止重複觸發 (如果是 touchend 就停止後續模擬的 click)
					if (eventType === 'touchend' && e.cancelable) {
						// e.preventDefault(); // 視情況決定是否開啟
					}
				}, { passive: true });
			});
			
			const hideUI = document.getElementById('hideUI');
			const uiLayer = document.getElementById('ui-layer');
			hideUI.addEventListener('click', () => {
				this.uiHide = !this.uiHide;
				const uiElements = ['ui-layer', 'mode-hint', 'feedback-hint', 'uea-hint', 'die-hint', 'link', 'lockGyro', 'useCamera', 'indicators'];

				if (!uiLayer.classList.contains('show')) {
					// --- 顯示過程 ---
					uiElements.filter(id => !((id === 'useCamera' && !this.canCam) || (id === 'feedback-hint' && !this.material))).forEach(id => {
						const el = document.getElementById(id);
						if (el) el.style.display = 'block';
					});
					
					// 稍微延遲（讓瀏覽器意識到 display 變了），再觸發動畫
					requestAnimationFrame(() => {
						uiLayer.classList.remove('hide');
						uiLayer.classList.add('show');
					});
					
					hideUI.style.color = "#999";
					hideUI.textContent = "HIDE UI";
				} else {
					// --- 隱藏過程 ---
					uiLayer.classList.remove('show');
					uiLayer.classList.add('hide'); // 1. 先跑動畫
					
					// 2. 等動畫跑完 (0.2s = 1200ms) 再隱藏 display
					setTimeout(() => {
						if (uiLayer.classList.contains('hide')) {
							uiElements.forEach(id => {
								const el = document.getElementById(id);
								if (el) el.style.display = 'none';
							});
						}
					}, 199); 
					
					hideUI.style.color = "#fff";
					hideUI.textContent = "▲";
				}
				
				document.querySelector('#linec').classList.toggle('spin-once');
				document.querySelector('#linec').classList.toggle('move-center');
			});
			
			// --- 綁定音樂選單 (新增邏輯) ---
			this.musicSelect = document.getElementById('music-select');
			if (this.musicSelect) {
				// 這裡使用 change 事件來實時切換
				this.musicSelect.onchange = async (e) => {
					await this.switchTrack(e.target.value);
				};
			}
			
			// input 選檔
			this.fileInput = document.getElementById("fileInput");
			this.fileInput.addEventListener("change", (e) => {
				const file = e.target.files[0];
				if (file) {
					const objectURL = URL.createObjectURL(file);
	
					// 加到 select
					const option = document.createElement("option");
					option.value = objectURL;
					option.textContent = file.name;
					this.musicSelect.appendChild(option);
		
					// 播放
					this.switchTrack(objectURL);
		
					// 恢復 UI
					this.fileInput.style.display = "none";
					this.musicSelect.style.display = "block";
					this.musicSelect.value = objectURL;
				}
			});
			this.urlInput = document.getElementById("urlInput");
			this.urlInput.addEventListener("change", () => {
				const url = this.urlInput.value;
				if (url) {
					const option = document.createElement("option");
					option.value = url;
					option.textContent = url;
					this.musicSelect.appendChild(option);
					
					this.switchTrack(url); // 再次呼叫播放
					
					// 恢復 UI
					this.urlInput.style.display = "none";
					this.musicSelect.style.display = "block";
					this.musicSelect.value = url;
				}
			});
			
			// --- 綁定 Shader 選單 ---
			this.shaderSelect = document.getElementById('shader-select');
			if (this.shaderSelect) {
				this.shaderSelect.onchange = async (e) => {
					const shaderPath = e.target.value;
					if (!shaderPath) return;

					try {
						await this.loadShader(shaderPath);
					} catch (err) {
						console.error('Failed to switch shader:', err);
					}
				};
			}

			this.eqSelect = document.getElementById('eq-select');
			if (this.eqSelect) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				this.eqSelect.onchange = (e) => {
					this.changeEQ(e.target.value);
				};
			}
			
			this.fsSelect = document.getElementById('fs-select');
			if (this.fsSelect) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				this.fsSelect.onchange = (e) => {
					this.changeFS(e.target.value);
				};
			}
			
			this.elvSelect = document.getElementById('elv-select');
			if (this.elvSelect) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				this.elvSelect.onchange = (e) => {
					this.effectsLv = e.target.value;
				};
			}
			
			this.ariSelect = document.getElementById('ari-select');
			if (this.ariSelect) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				this.ariSelect.onchange = (e) => {
					if(e.target.value=="ON") {
						this.ariEnable = true;
						this.ariLabel.textContent = '04';
					}
					else {
						this.ariEnable = false;
						this.ariLabel.textContent = '00';
					}
					
				};
			}
			
			this.verSelect = document.getElementById('ver-select');
			if (this.verSelect) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				this.verSelect.onchange = (e) => {
					this.verPath = e.target.value;
					if(this.verPath == "1") {
						this.bloomPass.enabled = false;
					} else {
						this.bloomPass.enabled = true;
					}
				};
			}
			
			this.volBar = document.getElementById('main-vol-bar');
			this.lBar = document.getElementById('main-l-bar');
			this.rBar = document.getElementById('main-r-bar');
			this.peakBar = document.getElementById('main-peak-bar');
			this.fpsLabel = document.getElementById('fps-value-label');
			this.fftlvLabel = document.getElementById('fftlv-value-label');
			this.ariLabel = document.getElementById('ari-value-label');
			
			const advLabel = document.getElementById('adv-label');
			if (advLabel) {
				// 使用箭頭函數確保 this 指向你的主程式物件
				advLabel.onclick = (e) => {
					const uiElements = ['fs-group', 'elv-group', 'ari-group', 'ver-group'];
					let display = 'none';
					let text = '▼';
					
					if(!this.advMode){
						display = 'block';
						text = '▲';
					}
					uiElements.forEach(id => {
						const el = document.getElementById(id);
						if (el) el.style.display = display;
					});
					
					this.advMode = !this.advMode;
					advLabel.textContent = text;
				};
			}

			// 如果還有 config 沒綁定成功，隔 50ms 再試一次 (直到抓到為止)
			if (this.audioMappings.length < configs.length) {
				setTimeout(bindLogic, 47);
			} else {
				//console.log("Universe UI 綁定成功");
			}
		};

		// 開始嘗試綁定
		bindLogic();
		
		//this.updateIdleMode(3000);
    }
	
	toggleDarkGlow(chance) {
		if (chance && Math.random() > chance) return; 
		
		// 切換布林值
		this.darkGlowMode = !this.darkGlowMode;
		
		if(this.material)
			this.material.uniforms.u_darkGlow.value = this.darkGlowMode ? 1.0 : 0.0;
		
		this.highlight('line3');
		this.highlight('line4');
		
		const hint = document.getElementById('mode-hint');
		// 更新 UI
		if (hint) {
			if (this.darkGlowMode) {
				hint.style.color = "#fff";
			} else {
				hint.style.color = "#999";
			}
		}
		//console.log("Glow Mode:", this.darkGlowMode);
	};
	
	toggleAudioFeedbackControl() {
		// 切換布林值
		this.feedbackMode = !this.feedbackMode;
		
		this.highlight('line1');
		this.highlight('line2');
		
		const hint = document.getElementById('feedback-hint');
		// 更新 UI
		if (hint) {
			if (this.feedbackMode) {
				hint.style.color = "#fff";
			} else {
				hint.style.color = "#999";
			}
		}
	};
	
	toggleUEA() {
		// 切換布林值
		this.ueaMode = !this.ueaMode;
		
		if(this.ueaMode) {
			this.uea.refresh();
			this.shuffle(this.uea.functions);
		}
		else {
			this.uea.clear();
		}
		
		this.highlight('line3');
		this.highlight('line1');
		
		const hint = document.getElementById('uea-hint');
		// 更新 UI
		if (hint) {
			if (this.ueaMode) {
				hint.style.color = "#fff";
			} else {
				hint.style.color = "#999";
			}
		}
	};
	
	toggleDIE() {
		this.dieLock = true;
		
		if (Math.random() > 0.236) {
			this.toggleAudioFeedbackControl(); 
		}
		if (Math.random() > 0.382) {
			this.toggleDarkGlow(); 
		}
		if (Math.random() > 0.618) {
			this.toggleUEA(); 
		}
		
		if(this.feedbackMode) this.moveList.push('up');
		if(this.darkGlowMode) this.moveList.push('down');
		if(this.ueaMode) this.moveList.push('left');
		
		this.moveLinec(this.moveList);
		setTimeout(() => this.moveLinec(), 322);
		this.moveList = [];
		
		const nextEQ = this.randomSelect("eqQueue", "currentEQIndex", this.eqSelect);
		this.changeEQ(nextEQ);
		
		const nextShader = this.randomSelect("shaderQueue", "currentShaderIndex", this.shaderSelect);
		this.loadShader(nextShader);
		
		this.dieLock = false;
		
		this.highlight('line2');
		this.highlight('line4');
		
		const hint = document.getElementById('die-hint');
		hint.style.color = '#fff';
		setTimeout(() => hint.style.color = '#999', 322);
	};
	
	changeEQ(index){
		// 檢查基礎環境
		if (!this.audioContext || !this.source || !this.analyser) {
			console.error("音訊元件未就緒");
			return;
		}
		
		const preset = this.eqList[index]; 
		if (!preset) return;

		const now = this.audioContext.currentTime;

		// --- 關鍵：根據 JSON 設定參數 ---
		this.fxFilter.type = preset.type; // 如 'lowpass', 'highpass'
		
		// 使用平滑過渡避免爆音
		this.fxFilter.frequency.setTargetAtTime(preset.freq, now, 0.09);
		this.fxFilter.Q.setTargetAtTime(preset.q || 1, now, 0.09);
		
		// 如果 JSON 有設定 gain (例如 peaking 濾波器需要)
		if (preset.gain !== undefined) {
			this.fxFilter.gain.setTargetAtTime(preset.gain, now, 0.09);
		}

		// UI 視覺連動
		const selector = document.getElementById('eq-selector');
		
		//console.log(`維度切換成功: ${preset.name}`, preset);
	}
	
	changeFS(size){
		// 檢查基礎環境
		if (!this.audioContext || !this.source || !this.analyser) {
			console.error("音訊元件未就緒");
			return;
		}
		
		/*this.analyser.fftSize = size;
		this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
		if(this.prevDataArray != this.analyser.frequencyBinCount) {
			this.prevDataArray = null;
		}*/
		this.analyserLeft.fftSize = size;
		this.analyserRight.fftSize = size;
		this.leftData = new Uint8Array(this.analyserLeft.frequencyBinCount);
		this.rightData = new Uint8Array(this.analyserRight.frequencyBinCount);
	}
	
	async loadShader(path){
		try {
			// 找到當前 Shader 的配置
			const config = this.fragList.find(s => s.path === path);
			
			// 如果該 Shader 不支援鏡頭，就強制關閉鏡頭以節省效能
			if (config) {
				this.canCam = config.canCam;
				if(this.overlay.style.display === "none"){
					if(path.includes('void')){
						this.audio.pause();
					}
					
					if(!this.canCam){
						if (this.cameraManager && this.cameraManager.isCameraActive) {
							await this.cameraManager.toggleCamera();
						}
						// 更新 UI 狀態
						this.useCamera.style.display = "none"; 
					} else {
						if(!this.uiHide) {
							this.useCamera.style.display = "block"; 
						}
					}
				} 
			}
			
			// 從 assets 路徑抓取新的片段著色器
			let fragPath = path;
			
			if(this.verPath != "LATEST") {
				fragPath = fragPath.replace('/shader/', '/shader/'+this.verPath+'/');
			}
			
			let vertPath = fragPath.replace('.frag', '.vert');
			
			const defaultVert = `void main() { gl_Position = vec4(position, 1.0); }`;

			// 2. 同時抓取兩者 (使用 Promise.all 比較快)
			const [fragRes, vertRes] = await Promise.all([
				fetch(`${fragPath}?t=${Date.now()}`),
				fetch(`${vertPath}?t=${Date.now()}`).catch(() => ({ ok: false })) // 抓不到也不要噴錯
			]);

			if (!fragRes.ok) throw new Error('Fragment shader not found');

			const newFragCode = await fragRes.text();
			const newVertCode = vertRes.ok ? await vertRes.text() : defaultVert;

			// 3. 更新材質
			if (this.material) {
				this.material.vertexShader = newVertCode;
				this.material.fragmentShader = newFragCode;
				this.material.needsUpdate = true; // 強制重新編譯
			}
			
			// --- 關鍵：換體邏輯 ---
			if (this.currentMesh) {
				this.scene.remove(this.currentMesh);
				this.currentMesh.geometry.dispose(); // 這裡最重要，不釋放手機會燙到爆
			}

			let geo;
			// 先把 material 的狀態重設回「標準值」
			this.material.blending = THREE.NormalBlending;
			this.material.depthWrite = true;
			this.material.depthTest = true;
			this.material.side = THREE.DoubleSide;
			this.material.transparent = false;

			if (config && config.mesh?.type === "Points") {
				geo = this.createStarField(config.mesh.count);
				this.currentMesh = new THREE.Points(geo, this.material);
				
				// Points 專屬
				this.material.transparent = true;
				this.material.blending = THREE.AdditiveBlending;
				this.material.depthWrite = false; 
			} else if (config && config.mesh?.type === "Sphere") {
				geo = new THREE.SphereGeometry(1, 64, 64); 
				this.currentMesh = new THREE.Mesh(geo, this.material);
				
				// Sphere 專屬
				this.material.transparent = true;
				this.material.depthWrite = false; 
			} else {
				// 預設 2D 畫布
				geo = new THREE.PlaneGeometry(2, 2, 3, 3);
				this.currentMesh = new THREE.Mesh(geo, this.material);
				// 這裡會套用最上方的重置值
			}

			this.scene.add(this.currentMesh);
		} catch (err) {
			console.error('Failed to switch shader:', err);
		}
	}
	
	createStarField(count = 10000) {
		const geometry = new THREE.BufferGeometry();
		
		// 每顆星需要 x, y, z 三個座標
		const positions = new Float32Array(count * 3);
		// 額外給每顆星一個獨特的 ID，方便在 Shader 裡做隨機運算
		const ids = new Float32Array(count);

		for (let i = 0; i < count; i++) {
			// 在一個直徑 10 的立方體空間內隨機散佈
			positions[i * 3] = (Math.random() - 0.618) * 11.09;
			positions[i * 3 + 1] = (Math.random() - 0.618) * 11.09;
			positions[i * 3 + 2] = (Math.random() - 0.618) * 11.09;
			
			ids[i] = i;
		}

		geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
		geometry.setAttribute('a_id', new THREE.BufferAttribute(ids, 1));
		
		return geometry;
	}

    updateAudioReaction() {
        if (!this.dataArray || !this.audioMappings.length) return;
		this.analyser.getByteFrequencyData(this.dataArray);
		this.analyserLeft.getByteFrequencyData(this.leftData);
		this.analyserRight.getByteFrequencyData(this.rightData);
		
		this.handleVol();
		
		/*const now = Date.now();

		if (!this.isBPMLocked) {
			const bassAvg = (this.dataArray[0] + this.dataArray[1] + this.dataArray[2]) / 3;
			const interval = now - this.lastFlashTime;
			
			// 1. 偵測門檻
			if (bassAvg > 200
				&& (!this.material
				|| (this.material.uniforms.u_volume.value > 0.2 
				&& this.material.uniforms.u_peak.value > 0.9 ))
				&& interval >= 300) {
				if (this.lastFlashTime !== 0 && interval <= 1000) {
					// 3. 計算 BPM 並做平滑處理
					const rawBPM = 60000 / interval;
					const roundedBPM = Math.round(rawBPM); 
					
					// 4. 反推回精確的間隔時間
					this.lockedInterval = 60000 / roundedBPM;
					this.isBPMLocked = true;
					if(this.material) {
						this.material.uniforms.u_bpm.value=roundedBPM;
					}
					
					//console.log(`BPM Locked: ${roundedBPM}, Interval: ${this.lockedInterval}ms`);
				}
				this.lastFlashTime = now;
				this.beatValue = 1.0;
			}
		} else {
			// 鎖定後循環邏輯
			if (now - this.lastFlashTime >= this.lockedInterval) {
				//this.beatValue = 1.0;
				//this.lastFlashTime = now;
				this.isBPMLocked = false;
			}
		}*/

		// 每一幀都讓能量衰減 (0.9 代表較長的餘暉，0.8 代表短促的閃爍)
		this.beatValue *= 0.9443; 
		if (this.beatValue < 0.009) this.beatValue = 0;

		this.audioMappings.forEach(mapping => {
			const customEl = document.getElementById(mapping.id); // 抓取 MapSlider 本體
			const el = mapping.el;
			
			// --- 計算目前滑桿的「開度百分比」 ---
			const min = parseFloat(el.min);
			const max = parseFloat(el.max);
			const val = parseFloat(el.value);
			
			// 算出 0.0 ~ 1.0 的比例
			const percent = (val - min) / (max - min);

			// 執行閃爍 (門檻設為 1% 的開度)
			if (customEl && customEl.flash) {
				// 只有當開度 > 1% 且 beatValue 真的有值時才閃
				if (percent > 0.009) {
					customEl.flash(this.beatValue);
				} else {
					customEl.flash(0);
				}
			}
			
			if (el.dataset.isDragging === "true") {
				const currentVal = parseFloat(el.value);
				this.params[mapping.key] = currentVal; // 同步最新數值
				
				const uKey = "u_" + mapping.key;
				if (this.material && this.material.uniforms[uKey]) {
					this.material.uniforms[uKey].value = currentVal;
				}
				return; // 跳過下方的音訊計算，但 Uniform 已經更新了
			}
			
			if(mapping.range){
				this.handleLegacy(mapping, min, max);
			}
			else {
				this.handleGivz(mapping, min, max);
				this.updateMagicCube();
			}
			
			el.value = this.params[mapping.key];

			// --- 更新 Material Uniforms ---
			if (this.material && this.material.uniforms) {
				const uKey = "u_" + mapping.key;
				if (this.material.uniforms[uKey]) {
					this.material.uniforms[uKey].value = this.params[mapping.key];
				}
			}
		});
    }
	
	handleVol() {
		let sum = 0;
		let peak = 0;
		const data = this.uea.process(this.dataArray);
		const len = data.length;

		for (let i = 0; i < len; i++) {
			const val = data[i];
			sum += val;
			// 計算峰值
			if (val > peak) peak = val;
		}
		
		const currentTarget = sum / len / 255.0;
		let currentPeak = peak / 255;
		
		const left = this.leftData;
		const right = this.rightData;
		const lenLR = left.length;
		let resultLeft = 0, resultRight = 0;

		for (let i = 0; i < lenLR; i++) {
			const valLeft = left[i];
			resultLeft += valLeft;
			
			const valRight = right[i];
			resultRight += valRight;
		}
		resultLeft = resultLeft / lenLR / 255.0;
		resultRight = resultRight / lenLR / 255.0;
		
		// 平滑化處理
		this.smoothedVolume += (currentTarget - this.smoothedVolume) * 0.1459;

		if(this.material){
			const lastPeak = this.material.uniforms.u_peak.value;
			// 擾動
			let jp = 1;
			for(let i=0; i<6; i++){
				if(peak === 255 && lastPeak === 1-(0.001918 * i)){
					jp = lastPeak - 0.001918;
					break;
				}
			}
			currentPeak = (jp !== 1 ? jp : peak / 255.0);
			
			// 更新 Uniforms
			this.material.uniforms.u_volume.value = currentTarget;
			this.material.uniforms.u_volume_smooth.value = Math.pow(this.smoothedVolume, 1.618) * 1.618;
			this.material.uniforms.u_last_volume.value = this.lastVolume;
			this.material.uniforms.u_left.value = resultLeft;
			this.material.uniforms.u_right.value = resultRight;
			
			// 如果你有預留峰值的 Uniform
			if(this.material.uniforms.u_peak) {
				this.material.uniforms.u_peak.value = currentPeak;
			}
		}

		if (this.volBar) {
			const uiVol = Math.min(Math.sqrt(currentTarget * 1.618), 1.0);
			// 將 0~1 轉換為 0%~100%
			this.volBar.style.transform = `scaleY(${uiVol})`;
		}
		if (this.peakBar) {
			const uiPeak = Math.min(Math.pow(currentPeak, 2.618), 1.0);
			this.peakBar.style.transform = `scaleY(${uiPeak})`;
		}
		if (this.lBar) {
			const uiLeft = Math.min(0.618 * Math.sqrt(resultLeft) + resultLeft, 1.0);
			this.lBar.style.transform = `scaleY(${uiLeft})`;
		}
		if (this.rBar) {
			const uiRight = Math.min(0.618 * Math.sqrt(resultRight) + resultRight, 1.0);
			this.rBar.style.transform = `scaleY(${uiRight})`;
		}

		// 儲存本次狀態供下次循環使用
		this.lastVolume = currentTarget;

		// 回傳一個 Map 或物件，方便後續擴充 (例如做動態縮放)
		return {
			average: currentTarget,
			smooth: this.smoothedVolume,
			peak: currentPeak
		};
	}
	
	handleLegacy(mapping, min, max){
		// --- 核心計算邏輯 (平均值、峰值、Power 縮放) ---
		let sum = 0;
		for (let i = mapping.range[0]; i <= mapping.range[1]; i++) sum += this.dataArray[i];
		let currentAvg = Math.max(0, (sum / (mapping.range[1] - mapping.range[0] + 1)));
		
		// 強化：扣除底噪門檻 (讓數值更有「空間」呼吸)
		const noiseFloor = 30; 
		currentAvg = Math.max(0, currentAvg - noiseFloor);

		// 強化：動態峰值 (快速上升，極慢下降)
		if (currentAvg > mapping.peak) mapping.peak += (currentAvg - mapping.peak) * 0.1314;
		else mapping.peak *= 0.995;
		
		mapping.el.style.setProperty('--peak', mapping.peak / (255 - noiseFloor));
		
		let ratio = Math.pow(currentAvg / Math.max(mapping.peak, 50), 1.618);

		// --- 更新數據與 UI ---
		const targetVal = min + (max - min) * ratio;

		// 核心：更新這個被引用的 params 物件
		this.params[mapping.key] += (targetVal - this.params[mapping.key]) * 0.0557;
	}
	
	handleGivz(mapping, min, max) {
		this.magicCube = [1,1,1,1,1,1];
		
		const data = this.uea.process(this.dataArray);
		const bands = this.updateBandIndices(this.analyser.fftSize, this.audioContext.sampleRate, data.length);
		const bandList = [bands.all, bands.low, bands.mid, bands.high];
		let hasSignal = 0;
		let result = 0;
		
		for (let b = 0; b < bandList.length; b++) {
			const band = bandList[b];
			if (band.count <= 0) continue;

			const N = band.count;
			
			// 先算總振幅判斷是否有訊號
			let totalAmp = 0;
			for (let i = band.start; i < band.end; i++) totalAmp += data[i];
			hasSignal = totalAmp > 1.0; 

			// 各項特徵計算 (你原本的 Switch 內容)
			switch (mapping.key) {
				case 'intensity': // 全域重心 (Spectral Centroid)
					let weightedSum = 0;
					let totalAmplitude = 0;
					for (let i = band.start; i < band.end; i++) {
						weightedSum += i * data[i];
						totalAmplitude += data[i];
					}
					band.result = totalAmplitude > 0 ? (weightedSum / totalAmplitude) / N : 0;
					break;

				case 'speed': // 全域飽滿度 (Spectral Flatness)
					let sumLog = 0;
					let sumArithmetic = 0;
					for (let i = band.start; i < band.end; i++) {
						const val = data[i];
						const cleanVal = Math.max(val, 0.0001); 
						sumLog += Math.log(cleanVal);
						sumArithmetic += val;
					}
					// 計算算術平均 (Arithmetic Mean)
					const am = sumArithmetic / N;
					
					// 計算幾何平均 (Geometric Mean) -> 使用 Exp(Avg(Log))
					const gm = Math.exp(sumLog / N);

					// 計算平坦度 (0.0 ~ 1.0)
					// 如果 am 為 0，平坦度設為 0
					band.result = am > 0 ? (gm / am) : 0;
					break;

				case 'complexity': // 全域複雜度 (Spectral Flux)
					if (!this.prevDataArray) this.prevDataArray = new Uint8Array(data.length);
					let flux = 0;
					for (let i = band.start; i < band.end; i++) {
						const diff = data[i] - this.prevDataArray[i];
						flux += Math.max(0, diff);
					}
					this.prevDataArray.set(data);

					let rawComplexity = Math.min(flux / (N * 8), 1.0); 
					let processedComplexity = Math.sqrt(rawComplexity); 

					this.lastComplexity = (this.lastComplexity || 0) * 0.618 + processedComplexity * 0.382;
					band.result = this.lastComplexity;
					break;
			}
		}
		
		result = this.resolveMetricWithVolumeAndPeak(bandList, this.material.uniforms.u_volume.value, this.material.uniforms.u_peak.value, this.material.uniforms.u_volume_smooth.value, mapping.key);
		
		// 初始化狀態對象 (防止 undefined 報錯)
		if (!mapping.state) {
			mapping.state = { min: result, max: result };
		}

		// 動態觀察範圍 (僅在有訊號時更新)
		if (hasSignal) {
			// 正常的 Min 更新
			mapping.state.min = Math.min(mapping.state.min, result) * 0.99881 + result * 0.00119;
			
			// 改進的 Max 更新：如果目前的結果大於紀錄，快速跟進；
			// 如果目前的結果小於紀錄，則緩慢下降（防止被舊的高點鎖死）
			if (result > mapping.state.max) {
				mapping.state.max = result; // 瞬間跟進最高點
			} else {
				mapping.state.max = mapping.state.max * 0.995 + result * 0.005; // 稍微加快下降速度 (0.001 -> 0.005)
			}
		}

		// 區間對映與非線性縮放
		let range = mapping.state.max - mapping.state.min;
		let normalized = range > 0.000107 ? (result - mapping.state.min) / range : 0.618;
		
		// 增加一點張力
		result = Math.sqrt(Math.max(0, normalized)); 

		// 更新 Peak (快升慢降)
		if (result > (mapping.peak || 0)) {
			mapping.peak = result;
		} else {
			mapping.peak *= 0.995; // 稍快一點的下降，視覺較俐落
		}
		
		// 映射回 User 設定的 min/max 並平滑化輸出
		const targetVal = min + (max - min) * result;
		const paramVal = this.params[mapping.key] + (targetVal - this.params[mapping.key]) * 0.1459; // 增加反應速度
		
		const zKey = this.audioMappings[this.zOrder.indexOf(mapping.key)].key;
		
		if(zKey == mapping.key) {
			this.params[mapping.key] = paramVal
		}
		else {
			this.params[zKey] = this.params[zKey] + (paramVal - this.params[zKey]) * 0.1459;
		}

		// 更新 UI (CSS Variable)
		if (mapping.el) {
			mapping.el.value = this.params[mapping.key];
			mapping.el.style.setProperty('--peak', mapping.peak);
		}
	}
	
	updateBandIndices(fftSize, sampleRate, N) {
		const safeN = Math.max(0, Math.floor(N));
		const binHz = sampleRate / Math.max(2, fftSize);
	
		const toIdx = (hz) => Math.max(0, Math.min(safeN, Math.floor(hz / binHz)));
	
		// 預設切分：低音 20–250 Hz、中音 250–4000 Hz、高音 4000 Hz～上限
		const lowStart = safeN > 0 ? Math.max(1, toIdx(20)) : 0;
		const lowEnd = Math.max(lowStart, toIdx(250));
	
		const midStart = lowEnd;
		const midEnd = Math.max(midStart, toIdx(4000));
	
		const highStart = midEnd;
		const highEnd = safeN;
	
		return {
			all:  { start: 0, end: N, count: N, result: 0},
			low:  { start: lowStart, end: lowEnd, count: lowEnd - lowStart, result: 0 },
			mid:  { start: midStart, end: midEnd, count: midEnd - midStart, result: 0 },
			high: { start: highStart, end: highEnd, count: highEnd - highStart, result: 0 },
		};
	}
	
	// 假設 metric4 是 [mAll, mLow, mMid, mHigh]（同一個指標算出的 4 個值）
	// currentTarget: 當下平均音量 (0..1)
	// currentPeak:   當下峰值 (0..1)
	// smoothedVol:   this.smoothedVolume (0..1)
	resolveMetricWithVolumeAndPeak(metric4, currentTarget, currentPeak, smoothedVol, channelKey = null) {
		const vAll  = metric4[0].result;
		const vLow  = metric4[1].result;
		const vMid  = metric4[2].result;
		const vHigh = metric4[3].result;

		// 記錄這一個通道（A / B / C）的 low / mid / high，供本幀 magicCube 使用
		if (channelKey && this._cubeBands) {
			this._cubeBands[channelKey] = { low: vLow, mid: vMid, high: vHigh };
		}

		let maxSub = vLow;
		if (vMid > maxSub) maxSub = vMid;
		if (vHigh > maxSub) maxSub = vHigh;

		const peakBoost = Math.min(0.382, currentPeak * 0.618);
		const subWeight = 0.236 + peakBoost;
		const allWeight = 1 - subWeight;

		return vAll * subWeight + maxSub * allWeight;
	}
	
	updateMagicCube() {
		const { complexity, intensity, speed } = this._cubeBands || {};
		if (!complexity || !intensity || !speed) return;

		// 各自先抓一個體感縮放係數，再 clamp 到 0..1，讓三個通道說話份量比較接近
		const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

		const normBand = (bandObj, scale) => ({
			low:  clamp01((bandObj.low  ?? 0) * scale),
			mid:  clamp01((bandObj.mid  ?? 0) * scale),
			high: clamp01((bandObj.high ?? 0) * scale),
		});

		const nC = normBand(complexity, 1.0);
		const nI = normBand(intensity, 1.0);
		const nS = normBand(speed, 1.0);

		for (let i = 0; i < 6; i++) {
			const [bC, bI, bS] = this.CUBE_PERMS[i];
			const mix = (nC[bC] * nI[bI] * nS[bS]);
			this.magicCube[i] += mix;
		}
	}
	
	async initAudio(audioPath = null) {
		// UI 與 陀螺儀 (保持不變) for legacy page
		document.getElementById('overlay').style.display = 'none';
		const uiElements = ['ui-layer', 'mode-hint', 'link', 'lockGyro', 'hideUI'];
		uiElements.forEach(id => {
			const el = document.getElementById(id);
			if (el) el.style.display = 'block';
		});
		
		// 初始化核心組件 (只做一次)
		if (!this.audioContext) {
			this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
			this.analyser = this.audioContext.createAnalyser();
			this.analyser.fftSize = 2048;
			this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
			
			this.splitter = this.audioContext.createChannelSplitter(2);
			this.analyserLeft = this.audioContext.createAnalyser();
			this.analyserRight = this.audioContext.createAnalyser();
			this.analyserLeft.fftSize = 2048;
			this.analyserRight.fftSize = 2048;
			this.leftData = new Uint8Array(this.analyserLeft.frequencyBinCount);
			this.rightData = new Uint8Array(this.analyserRight.frequencyBinCount);
			
			// ⭐ 新增 Panner
			this.panner = this.audioContext.createPanner();
			this.panner.panningModel = 'HRTF';     // 立體空間感
			this.panner.distanceModel = 'inverse';
			this.panner.refDistance = 1;
			this.panner.maxDistance = 123;
			this.panner.rolloffFactor = 0.09;
			
			// 在 constructor 裡先建好這三個閥門
			this.fxFilter = this.audioContext.createBiquadFilter();
			// --- 關鍵設定：讓它一開始是透明的 ---
			this.fxFilter.type = 'lowpass'; 
			this.fxFilter.frequency.value = 20000; // 20kHz 幾乎等於沒過濾
			this.fxFilter.Q.value = 1;             // 標準品質，不產生尖峰
			
			this.compressor = this.audioContext.createDynamicsCompressor();
			this.synthDelay = this.audioContext.createDelay(0.00119);
			
			const feedForward = [0.0002798, 0.0004527, 0.0002798];
			const feedBack = [1.01314, -1.999267, 0.98686];
			this.iirFilter = this.audioContext.createIIRFilter(feedForward, feedBack);

			this.distDriveGain = this.audioContext.createGain(); // 破音強度
			this.waveShaper = this.audioContext.createWaveShaper();
			this.waveShaper.oversample = "4x";
			this.distDriveGain.gain.value = 1.0; // 確保訊號預設能通過
			this.reverbNode = this.audioContext.createConvolver();
			this.wetReverbGain = this.audioContext.createGain(); // 混響強度
			this.wetReverbGain.gain.value = 0.1; // 預設一點點就好，不然會很糊
			this.mainGain = this.audioContext.createGain();      // 總音量
			
			this.feedback = new FeedbackManager(this.renderer, {
				gain: this.mainGain,
				filter: this.fxFilter,
				compressor: this.compressor,
				reverb: this.wetReverbGain,
				distortion: this.distDriveGain,
				panner: this.panner
			});
			
			this.applyEffects(this.feedback);
		}

		// 模式切換邏輯
		if (audioPath === 'mic') {
			// --- 進入麥克風模式 ---
			
			// 停止並斷開 MP3
			if (this.audio) {
				this.audio.pause();
				// 如果有 MP3 source，斷開它與分析器的連線
				if (this.source) this.source.disconnect();
			}

			try {
				const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
				// 建立麥克風 Source
				this.micSource = this.audioContext.createMediaStreamSource(stream);
				this.analyser.smoothingTimeConstant = 0.8;
				this.micSource.connect(this.analyser);
				//this.analyser.connect(this.panner);
				
				// 注意：麥克風不要接 destination，否則會出現恐怖的迴授音(嘯叫)
				this.analyser.disconnect();
				
				//console.log("Mode: Microphone Input");
			} catch (err) {
				console.error("Mic access failed", err);
				return;
			}
		} else {
			// --- 進入 MP3 模式 ---
			
			// 斷開麥克風連線
			if (this.micSource) {
				this.micSource.disconnect();
				this.micSource = null;
			}

			// 初始化或更新 MP3 播放器
			if (!this.audio) {
				this.audio = new Audio();
				this.audio.crossOrigin = "anonymous";
				this.audio.loop = true;
				this.source = this.audioContext.createMediaElementSource(this.audio);
			}

			// --- 重新接水管 ---
			this.source.connect(this.panner);
			this.panner.connect(this.fxFilter);

			// 路線 A：主幹線 (Dry)
			this.fxFilter.connect(this.mainGain);
			this.distDriveGain.connect(this.waveShaper);
			this.waveShaper.connect(this.mainGain);

			// 路線 B：混響支線 (Wet) 
			//this.fxFilter.connect(this.reverbNode);      // 支線分流
			this.reverbNode.connect(this.wetReverbGain); // 經過 Reverb 後接閥門
			this.wetReverbGain.connect(this.mainGain);   // 混回分析器 (這樣視覺也會看到殘響)
			
			this.compressor.connect(this.mainGain);
			this.synthDelay.connect(this.mainGain);
			this.iirFilter.connect(this.mainGain);

			// 最後匯合
			this.mainGain.connect(this.analyser);
			this.analyser.connect(this.audioContext.destination);
			this.mainGain.connect(this.splitter);
			this.splitter.connect(this.analyserLeft, 0);  // left channel
			this.splitter.connect(this.analyserRight, 1); // right channel
			this.splitter.connect(this.audioContext.destination);

			// 換歌並播放
			this.dataArray.fill(0);
			this.leftData.fill(0);
			this.rightData.fill(0);
			this.audio.src = audioPath;
			this.audio.type = "audio/mp4";
			await this.audio.play();
			this.isBPMLocked = false;
			this.lastFlashTime = 0;  // 關鍵：歸零
			this.lockedInterval = 0;
			//console.log("Mode: MP3 File - " + audioPath);
		}

		if (this.audioContext.state === 'suspended') {
			await this.audioContext.resume();
		}
	}
	
	applyEffects(feedback) {
		const now = this.audioContext.currentTime;
		const rampTime = 0.618;
		
		const length = this.audioContext.sampleRate * 3 * feedback.R; // 2秒的殘響
		const impulse = this.audioContext.createBuffer(2, length, this.audioContext.sampleRate);
		for (let i = 0; i < 2; i++) {
			const channelData = impulse.getChannelData(i);
			for (let j = 0; j < length; j++) {
				// 生成指數衰減的白噪音
				channelData[j] = (Math.random() * 1.618 * feedback.G - 1) * Math.pow(1 - j / length * feedback.B, 2) * feedback.A;
			}
		}
		this.reverbNode.buffer = impulse;
		
		if(this.effectsLv==1) {
			return;
		}
		
		try {
			const k = feedback.R * 0.0901;      // mapping amount → strong nonlinearity
			const nSamples = 44100;      // high-resolution curve
			const curve = new Float32Array(nSamples);

			for (let i = 0; i < nSamples; i++) {
				const x = (i / nSamples) * 2 - 1; // -1 to +1
				curve[i] = ((1 + k) * x * feedback.G) / feedback.B / (1 + k * Math.abs(x)) / feedback.A;
			}
			this.waveShaper.curve = curve;
		} catch (err) {
			console.error("Failed to generate distortion curve:", err);
			this.waveShaper.curve = new Float32Array([0]); // safe fallback
		}
		
		if(this.effectsLv==2) {
			return;
		}
		
		this.compressor.knee.setTargetAtTime(6.856 * feedback.R, now, rampTime);
		this.compressor.ratio.setTargetAtTime(4.24 * feedback.G, now, rampTime);
		this.compressor.attack.setTargetAtTime(0.005 * feedback.B, now, rampTime);
		this.compressor.release.setTargetAtTime(0.0382 * feedback.A, now, rampTime);
		
		if(this.effectsLv==3) {
			return;
		}
		
		this.synthDelay.delayTime.setTargetAtTime(0.0001069 * feedback.fftLv, now, rampTime);
		
		if(this.effectsLv==4) {
			return;
		}
		
		const feedForward = [feedback.R, feedback.G, feedback.R];
		const feedBackward = [feedback.B, -feedback.A, 1.618-feedback.B];
		this.iirFilter.feedForward = feedForward;
		this.iirFilter.feedBackward = feedBackward;
		
		if(this.effectsLv==5) {
			return;
		}
	}
	
	// 在你的 AudioMap 類別內
	async switchTrack(audioPath) {
		// 清理舊的 audio 物件
		if (audioPath === "file") {
			// 顯示 input，隱藏 select
			this.musicSelect.style.display = "none";
			this.fileInput.style.display = "block";
			this.fileInput.click(); // 使用者必須自己點擊才會觸發
		}
		else if (audioPath === "url") {
			this.musicSelect.style.display = "none";
			this.urlInput.style.display = "block";
			this.urlInput.focus();
		}
		else {
			// 清理舊的 Universe 聲部
			if (this.genVoices && this.genVoices.length > 0) {
					this.genVoices.forEach(v => {
					try {
						v.stop();
					} catch(e) {}
				});
				this.genVoices = null;
			}
			if (this.genInterval) {
				clearInterval(this.genInterval);
				this.genInterval = null;
			}
			
			if (this.audio) {
				this.audio.pause();
				this.audio.src = "";
				this.audio.load();
				// 註：MediaElementSource 建立後通常無法中斷，
				// 建議維持同一個 Context，只換 Audio 物件的 src。
			}
			
			if (audioPath === "gen") {
				await this.evolvingUniverseSymphony();
			}
			else {
				await this.initAudio(audioPath);
			}
		}
	}
	
	// 隨機 ADSR 包絡線
	applyRandomADSR(gainNode, now, duration) {
		const attack = Math.random() * 0.9382 + 0.1459;   // 0.2 ~ 1.0 秒
		const decay = Math.random() * 0.618 + 0.1459;    // 0.2 ~ 0.7 秒
		const sustain = Math.random() * 0.0557 + 0.01314; // 0.02 ~ 0.07 音量
		const release = Math.random() * 0.9442 + 0.618;  // 0.5 ~ 1.5 秒
	
		gainNode.gain.setValueAtTime(0, now);
		gainNode.gain.linearRampToValueAtTime(0.1459, now + attack); // Attack
		gainNode.gain.linearRampToValueAtTime(sustain, now + attack + decay); // Decay → Sustain
		gainNode.gain.setValueAtTime(sustain, now + duration - release); // Sustain
		gainNode.gain.linearRampToValueAtTime(0, now + duration); // Release
	}

	// 隨機波形選擇
	randomWaveform() {
		const waveforms = ["sine", "square", "sawtooth", "triangle"];
		return waveforms[Math.floor(Math.random() * waveforms.length)];
	}

	createVoice(audioCtx, masterGain, waveform, now) {
		const osc = audioCtx.createOscillator();
		osc.type = waveform;
	
		const gain = audioCtx.createGain();
		osc.connect(gain);
		gain.connect(masterGain);
	
		const duration = Math.random() * 1.618 + 1.618; // 每個聲部 1.5 ~ 3.5 秒
		this.applyRandomADSR(gain, now, duration);
	
		// 隨機泛音層
		const harmonicsCount = Math.floor(Math.random() * 3) + 2;
		for (let i = 2; i <= harmonicsCount; i++) {
			const harmonicOsc = audioCtx.createOscillator();
			harmonicOsc.type = waveform;
			harmonicOsc.frequency.value = osc.frequency.value * i;
			const harmonicGain = audioCtx.createGain();
			harmonicGain.gain.value = 0.01314 / i;
			harmonicOsc.connect(harmonicGain);
			harmonicGain.connect(masterGain);
			harmonicOsc.start(now);
			harmonicOsc.stop(now + duration); // ⭐ 泛音也要停
			this.genVoices.push(harmonicOsc);
		}
	
		osc.start(now);
		setInterval(() => {
			const t = audioCtx.currentTime;
			gain.gain.setValueAtTime(0, t);           // 暫停
			gain.gain.setValueAtTime(0.0901, t + 0.382);     // 恢復
		}, duration * 1000); // 用 duration 當 interval
		return osc;
	}

	async evolvingUniverseSymphony() {
		const now = this.audioContext.currentTime;
		
		// 建立三個聲部
		this.genVoices = [];
		const osc1 = this.createVoice(this.audioContext, this.panner, this.randomWaveform(), now);
		const osc2 = this.createVoice(this.audioContext, this.panner, this.randomWaveform(), now);
		const osc3 = this.createVoice(this.audioContext, this.panner, this.randomWaveform(), now);
		this.genVoices.push(osc1, osc2, osc3);
	}
	
	// 把任意頻率映射到最近的音階頻率
	mapToScale(freq, baseFreq = 261.63, type = "major") {
		// 十二平均律公式
		const majorSteps = [0, 2, 4, 5, 7, 9, 11, 12]; // 大調
		const minorSteps = [0, 2, 3, 5, 7, 8, 10, 12]; // 自然小調
		const steps = type === "major" ? majorSteps : minorSteps;
	
		// 建立音階頻率表
		const scaleFreqs = steps.map(step => baseFreq * Math.pow(2, step / 12));
	
		// 找出最接近的音階頻率
		let closest = scaleFreqs[0];
		let minDiff = Math.abs(freq - closest);
		for (let i = 1; i < scaleFreqs.length; i++) {
			const diff = Math.abs(freq - scaleFreqs[i]);
			if (diff < minDiff) {
			minDiff = diff;
			closest = scaleFreqs[i];
			}
		}
		return closest;
	}
	
	updateFrequencies(smoothed) {
		if (!this.audioContext || !this.genVoices) return;
		
		// 初始參數
		const G = 6.67430e-11;
		const rho = 1e-26;
		const k = 0;
		const Lambda = 1e-52;
		const now = this.audioContext.currentTime;
		const a = Math.pow(this.timeAnchor / 10, 2/3);
		const term1 = (8 * Math.PI * G / 3) * rho;
		const term2 = -k / (a * a);
		const term3 = Lambda / 3;
		const H2 = (term1 + term2 + term3) * smoothed[0];

		// 🎶 主奏 (動態旋律)
		let f1 = Math.sqrt(H2) * 1e-20;
		f1 = Math.min(Math.max(f1, 200), 2000);
		this.genVoices[0].frequency.linearRampToValueAtTime(
			this.mapToScale(f1), 
			now + smoothed[1] // 平滑過渡，像旋律線條
		);

		// 🎶 伴奏 (和聲背景)
		let f2 = rho * 1e5 * smoothed[2];
		f2 = Math.min(Math.max(f2, 200), 2000);
		this.genVoices[1].frequency.exponentialRampToValueAtTime(
			this.mapToScale(f2), 
			now + 1.0 // 更慢的過渡，像和聲鋪陳
		);

		// 🎶 節奏 (drop / syncopation)
		let f3 = Lambda * 1e25;
		f3 = Math.min(Math.max(f3, 200), 2000);
		this.genVoices[3].frequency.setValueAtTime(
			Math.min(this.mapToScale(f3) * smoothed[3], 24000), 
			now // 硬切，製造節奏衝擊
		);

		this.timeAnchor++;
	}
	
	/**
	 * 啟動陀螺儀
	 * @param {Object} config - 設定參數 { range: 45 }
	 * @param {Function} onUpdate - 更新時的回呼 (data) => {}
	 */
	async initGyro(config = {}, onUpdate = null) {
		const settings = { range: config.range || 45, ...config };
		
		// 將這些變數存在閉包內，確保 reset 後能重新校準
		let baseQ = null;
		let startOffset = { x: 0, y: 0 };
		let firstFrameProcessed = false;

		// 權限請求 (iOS 專用)
		let granted = false;
		if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
			try {
				const permission = await DeviceOrientationEvent.requestPermission();
				granted = (permission === 'granted');
			} catch (e) {
				granted = false;
			}
		} else {
			granted = true; 
		}

		if (!granted) return { success: false };

		const eulerToQuaternion = (alpha, beta, gamma) => {
			const _x = (beta || 0) * (Math.PI / 180);
			const _y = (gamma || 0) * (Math.PI / 180);
			const _z = (alpha || 0) * (Math.PI / 180);
			const cX = Math.cos(_x / 2), sX = Math.sin(_x / 2);
			const cY = Math.cos(_y / 2), sY = Math.sin(_y / 2);
			const cZ = Math.cos(_z / 2), sZ = Math.sin(_z / 2);
			// Z-X-Y 順序
			return [
				sX * cY * cZ - cX * sY * sZ,
				cX * sY * cZ + sX * cY * sZ,
				cX * cY * sZ + sX * sY * cZ,
				cX * cY * cZ - sX * sY * sZ
			];
		};
		
		// 在 handleOrientation 外部定義狀態，用來保存上一次的平滑值
		let smoothX = 0;
		let smoothY = 0;
		const lerpFactor = 0.0557; // 防手震強度：0.01 ~ 0.1 之間。越小越穩，但延遲感會增加。

		// --- 抽離出的重置函數 ---
		const resetBase = (currentQ, dx, dy) => {
			baseQ = currentQ;
			startOffset.x = dx;
			startOffset.y = dy;
			
			// 同步重置平滑值，避免重置後畫面「彈跳」回中央
			smoothX = 0;
			smoothY = 0;
			
			//console.log("Gyro Base Reset!");
		};
		
		const handleOrientation = (event) => {
			if (event.beta === null || event.gamma === null || (this.isGyroLocked && baseQ !== null)) return;

			const currentQ = eulerToQuaternion(event.alpha, event.beta, event.gamma);
			const [qx, qy, qz, qw] = currentQ;

			const dx = 2 * (qx * qz + qw * qy);
			const dy = 2 * (qy * qz - qw * qx);

			// 第一次執行或手動重置後會進來
			if (baseQ === null) {
				resetBase(currentQ, dx, dy);
				//return;
			}

			const sensitivity = 90 / settings.range;

			// 這是本次採樣得到的「目標值」
			let targetX = (dx - startOffset.x) * sensitivity;
			let targetY = (dy - startOffset.y) * sensitivity;

			// --- 防手震核心：線性插值 (Lerp) ---
			// Formula: Current = Current + (Target - Current) * Factor
			smoothX += (targetX - smoothX) * lerpFactor;
			smoothY += (targetY - smoothY) * lerpFactor;

			if (onUpdate) {
				onUpdate({
					// 使用平滑後的數值，並進行邊界限制
					x: Math.max(-1, Math.min(1, smoothX)),
					y: Math.max(-1, Math.min(1, smoothY))
				});
			}
		};


		window.addEventListener('deviceorientation', handleOrientation);
		
		const indicators = document.querySelectorAll('.gyro-indicator');
		indicators.forEach(el => {
			el.addEventListener('click', () => {
				// 將 baseQ 設為 null，下次 handleOrientation 執行時就會觸發 resetBase
				baseQ = null;
				this.updateGyroUI();
				
				// 可加入視覺回饋，讓使用者知道有點到
				el.style.color = '#fff';
				setTimeout(() => el.style.color = '#999', 300);
			});
		});
		
		await this.unlockGyro();
		
		return {
			success: true,
			reset: () => { 
				baseQ = null; 
				//console.log("Gyro Recalibrated");
			},
			stop: () => window.removeEventListener('deviceorientation', handleOrientation)
		};
	}

	updateGyroUI() {
		const { x, y } = this.orient; // 這是你處理後的 -1 ~ 1 數值
		
		// 更新數值顯示
		const valDisplay = document.getElementById('gyro-values');
		if (valDisplay) valDisplay.innerText = `X: ${x.toFixed(2)}, Y: ${y.toFixed(2)}`;

		// 取得元件
		const up = document.getElementById('gyro-up');
		const down = document.getElementById('gyro-down');
		const left = document.getElementById('gyro-left');
		const right = document.getElementById('gyro-right');

		if (!up) return;

		// 邏輯：值 > 0 顯示 (根據你的座標定義，Y 通常是前後，X 是左右)
		// 這裡假設 Y 負值為上，正值為下；X 負值為左，正值為右
		up.style.display    = (y > 0.1) ? 'block' : 'none'; // 向上傾斜
		down.style.display  = (y < -0.1)  ? 'block' : 'none'; // 向後傾斜
		left.style.display  = (x < -0.1) ? 'block' : 'none'; // 向左傾斜
		right.style.display = (x > 0.1)  ? 'block' : 'none'; // 向右傾斜
	}
	
	async startEngine(shaderPath) {
		// 將 init 的邏輯搬進來
		const width = window.innerWidth;
		const height = window.innerHeight;
		this.scene = new THREE.Scene();
		
		this.camera = new THREE.OrthographicCamera(-1.0, 1.0, 1.0, -1.0, -1.0, 1.0);
		this.cameraL = new THREE.OrthographicCamera(-0.997, 1.0, 1.0, -1.0, -1.0, 1.0);
		this.cameraR = new THREE.OrthographicCamera(-1.0, 0.997, 1.0, -1.0, -1.0, 1.0);
		this.cameraU = new THREE.OrthographicCamera(-1.0, 1.0, 0.995, -1.0, -1.0, 1.0);
		this.cameraD = new THREE.OrthographicCamera(-1.0, 1.0, 1.0, -0.995, -1.0, 1.0);
		this.cameraF = new THREE.OrthographicCamera(-1.0, 1.0, 1.0, -1.0, -0.992, 1.0);
		this.cameraB = new THREE.OrthographicCamera(-1.0, 1.0, 1.0, -1.0, -1.0, 0.992);
		this.arrayCamera = new THREE.ArrayCamera([this.cameraL, this.cameraF, this.cameraU, this.cameraR, this.cameraB, this.cameraD]);
		
		this.renderer = new THREE.WebGLRenderer({ antialias: true });
		//this.renderer.outputColorSpace = SRGBColorSpace;
		//this.renderer.toneMapping = THREE.NeutralToneMapping; // 必須要有 Tone Mapping 來壓制高光
		this.renderer.toneMappingExposure = 1.618;
		this.renderer.setSize(width, height);
		this.composer = new EffectComposer(this.renderer);
		
		document.getElementById('container').appendChild(this.renderer.domElement);

		// 設定 Material (使用 this.params)
		this.material = new THREE.ShaderMaterial({
			uniforms: {
				u_res: { value: new THREE.Vector2(width, height) },
				u_time: { value: 0.0 },
				u_volume: { value: 0.0 },
				u_volume_smooth: { value: 0.0 },
				u_last_volume: { value: 0.0 },
				u_peak: { value: 0.0 },
				u_orient: { value: new THREE.Vector2(0.5, 0.5) },
				// --- 加入 UI 參數 ---
				u_intensity: { value: this.params.intensity },
				u_complexity: { value: this.params.complexity },
				u_speed: { value: this.params.speed },
				u_left: { value: this.params.left },
				u_right: { value: this.params.right },
				u_darkGlow: { value: 0.0 },
				u_progress: { value: 0.0 },
				u_camera: { value: new THREE.Texture() }, // 先給一個空紋理佔位
				u_useCamera: { value: 0.0 },
				u_prevFrame: { value: new THREE.Texture() },
				u_bpm: { value: 60.0 },
				u_camIndex: { value: 1.0}
			},
			vertexShader: `void main() { gl_Position = vec4(position, 1.0); }`,
			fragmentShader: `void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }`
		});

		await this.loadShader(shaderPath);
		//const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
		//this.scene.add(mesh);
		
		// 2. 第一道工序：把你的 3D 場景正常畫出來（就像平常的 renderer.render）
		this.renderPass = new RenderPass(this.scene, this.cameraB);
		this.composer.addPass(this.renderPass);
		
		this.ssaoPass = new SSAOPass(this.scene, this.cameraB, width, height);
		this.ssaoPass.kernelRadius = 0.382;      // 陰影擴散的範圍半徑
		this.ssaoPass.minDistance = -0.382;  // 最小影響距離
		this.ssaoPass.maxDistance = 0.382;    // 最大影響距離
		this.composer.addPass(this.ssaoPass);

		// 3. 第二道工序：加上泛光特效（讓畫面中發光或亮部的部分暈開）
		this.bloomPass = new UnrealBloomPass(
			new THREE.Vector2(window.innerWidth, window.innerHeight),
			0.005,   // 強度拉大（例如 2.0 ~ 3.0）
			0.005,   // 半徑
			0.005   // 閾值壓到極低，讓幾乎所有帶點顏色的地方都開始暈開
		);
		//this.bloomPass.enabled = false;
		this.composer.addPass(this.bloomPass);
		
		this.rgbShiftPass = new ShaderPass(RGBShiftShader);
		this.rgbShiftPass.uniforms['amount'].value = 0; // 偏移強度
		this.composer.addPass(this.rgbShiftPass);
		this.rgbShiftPass.enabled = false;
		
		/*const glitchPass = new GlitchPass();
		glitchPass.enabled = false;
		this.composer.addPass(glitchPass);
		
		const dotPass = new DotScreenPass(new THREE.Vector2(0, 0), 0.618, 0.809);
		dotPass.enabled = false;
		this.composer.addPass(dotPass);*/
		
		const gammaPass = new ShaderPass(GammaCorrectionShader);
		//this.composer.addPass(gammaPass);
		
		const outputPass = new OutputPass();
		this.composer.addPass(outputPass); // 必須放在最後一個！

		let targetInterval = 4;

		setInterval(() => {
			if (!this.dataArray || !this.audioMappings.length) return;
			if(this.ariEnable) {
				const now = Date.now();

				if (!this.isBPMLocked) {
					const bassAvg = (this.dataArray[0] + this.dataArray[1] + this.dataArray[2]) / 3;
					const interval = now - this.lastFlashTime;
					
					// 1. 偵測門檻
					if (bassAvg > 123.06
						&& (!this.material
						|| (this.material.uniforms.u_volume.value > 0.1618 
						&& this.material.uniforms.u_peak.value > 0.9442 ))
						&& interval >= 300) {
						if (this.lastFlashTime !== 0 && interval <= 1000) {
							// 3. 計算 BPM 並做平滑處理
							const rawBPM = 60000 / interval;
							const roundedBPM = Math.round(rawBPM); 
							
							// 4. 反推回精確的間隔時間
							this.lockedInterval = 60000 / roundedBPM;
							this.isBPMLocked = true;
							if(this.material) {
								this.material.uniforms.u_bpm.value=roundedBPM;
							}
							
							//console.log(`BPM Locked: ${roundedBPM}, Interval: ${this.lockedInterval}ms`);
						}
						this.lastFlashTime = now;
						this.beatValue = 1.0;
						/*this.analyser.getByteFrequencyData(this.dataArray);
						this.analyserLeft.getByteFrequencyData(this.leftData);
						this.analyserRight.getByteFrequencyData(this.rightData);*/
						this.internalUpdate(0, interval);
						
						if(this.params['intensity']>0.618 && this.params['complexity']>0.618) {
							
							this.zOrder = ['intensity', 'speed', 'complexity'];
							
							//glitchPass.enabled = true;
						}
						else {
							const values = this.zOrder.map(key => this.params[key]);
							const maxIndex = values.indexOf(Math.max(...values));
							const minIndex = values.indexOf(Math.min(...values));
							
							const tempOrder = this.zOrder.indexOf('speed');
							
							if(interval > 618) {
								this.zOrder[tempOrder] = this.zOrder[minIndex];
								this.zOrder[minIndex] = 'speed';
							}
							else {
								this.zOrder[tempOrder] = this.zOrder[maxIndex];
								this.zOrder[maxIndex] = 'speed';
							}
							
							if(this.feedback) {
								this.bloomPass.strength = this.smoothEffect(this.bloomPass.strength, this.feedback.R * 0.09, 0.0031, 0.0081);
								this.bloomPass.radius = this.smoothEffect(this.bloomPass.radius, this.feedback.G * 0.09, 0.0031, 0.0081);
								this.bloomPass.threshold = this.smoothEffect(this.bloomPass.threshold, this.feedback.B * 0.09, 0.0031, 0.0081);
							}
						}
					}
					else {
						if(this.params['speed']<0.382 && this.params['intensity'] > this.params['complexity']) {
							const values = this.zOrder.map(key => this.params[key]);
							const maxIndex = values.indexOf(Math.max(...values));
							const minIndex = values.indexOf(Math.min(...values));
							
							const intensityOrder = this.zOrder.indexOf('intensity');
							const complexityOrder = this.zOrder.indexOf('complexity');
							this.zOrder[intensityOrder] = 'complexity';
							this.zOrder[complexityOrder] = 'intensity';
							
							/*dotPass.uniforms[ 'angle' ].value = this.params['intensity'] * 0.618;
							dotPass.uniforms[ 'scale' ].value = this.params['complexity'] * 0.382;
							
							dotPass.enabled = true;*/
						}
						else {
							this.zOrder = ['intensity', 'speed', 'complexity'];
							
							this.rgbShiftPass.uniforms['amount'].value = 0.0004527 / (this.params['speed'] + 0.09);
							this.rgbShiftPass.enabled = true;
						}
					}
				} else {
					// 鎖定後循環邏輯
					if (now - this.lastFlashTime >= this.lockedInterval) {
						//this.beatValue = 1.0;
						//this.lastFlashTime = now;
						this.isBPMLocked = false;
						
						//this.bloomPass.enabled = false;
						this.rgbShiftPass.enabled = false;
						//glitchPass.enabled = false;
						//dotPass.enabled = false;
					}
				}
			}
		}, targetInterval);
		
		let lastTime = performance.now();
		let frameCount = 0;	
		let fps = 60;
		
		// 啟動渲染迴圈
		const animate = (now) => {
			requestAnimationFrame(animate);
			
			if (document.hidden) return;
			
			const delta = now - lastTime;
			
			this.internalUpdate(frameCount, delta); // 處理音訊、時間、Uniforms 同步

			frameCount++;

			if (delta >= 1000) {
                fps = Math.round((frameCount * 1000) / delta);
				frameCount = 0;
                lastTime = now;
				
				if (this.fpsLabel) {
					this.fpsLabel.textContent = fps;
				}
			}
		};
		animate();
		
		// 處理 Resize
		window.addEventListener('resize', () => {
			const width = window.innerWidth;
			const height = window.innerHeight;
			
			this.renderer.setSize(width, height);
			this.composer.setSize(width, height);
			this.ssaoPass.setSize(width, height);
			this.bloomPass.setSize(width, height);
			this.rgbShiftPass.setSize(width, height);
			this.material.uniforms.u_res.value.set(width, height);
		});
	}
	
	setSSAO(index){
		this.renderPass.camera = this.arrayCamera.cameras[index];
		this.ssaoPass.camera = this.arrayCamera.cameras[index];
		this.ssaoPass.kernelRadius = this.smoothEffect(this.ssaoPass.kernelRadius, this.params['intensity'], 0.382, 0.618);
		this.ssaoPass.minDistance = this.smoothEffect(this.ssaoPass.minDistance, -1 * this.params['complexity'], -0.618, -0.382);
		this.ssaoPass.maxDistance = this.smoothEffect(this.ssaoPass.maxDistance, this.params['speed'], 0.382, 0.618);
	}
	
	smoothEffect(src, target, min, max){
		return Math.min(Math.max(src + (target - src) * 0.005, min), max);
	}
	
	stepIIR(current, target, alpha) {
		// 限制 alpha 落在 (0, 1]，避免超過範圍造成失控或停滯
		const a = Math.min(1, Math.max(0.0001, 1 / alpha));
		return (1 - a) * current + a * target;
	}
	
	updateShaderUniforms() {
		this.iirParams.intensity = this.stepIIR(
			this.iirParams.intensity,
			this.material.uniforms.u_intensity.value,
			this.magicCube[0]
		);
		this.iirParams.complexity = this.stepIIR(
			this.iirParams.complexity,
			this.material.uniforms.u_complexity.value,
			this.magicCube[1]
		);
		this.iirParams.speed = this.stepIIR(
			this.iirParams.speed,
			this.material.uniforms.u_speed.value,
			this.magicCube[2]
		);
		this.iirParams.volume = this.stepIIR(
			this.iirParams.volume,
			this.material.uniforms.u_volume.value,
			this.magicCube[3]
		);
		this.iirParams.peak = this.stepIIR(
			this.iirParams.peak,
			this.material.uniforms.u_peak.value,
			this.magicCube[4]
		);
		this.iirParams.volume_smooth = this.stepIIR(
			this.iirParams.volume_smooth,
			this.material.uniforms.u_volume_smooth.value,
			this.magicCube[5]
		);

		this.material.uniforms.u_intensity.value = this.iirParams.intensity;
		this.material.uniforms.u_complexity.value = this.iirParams.complexity;
		this.material.uniforms.u_speed.value = this.iirParams.speed;
		this.material.uniforms.u_volume.value = this.iirParams.volume;
		this.material.uniforms.u_peak.value = this.iirParams.peak;
		this.material.uniforms.u_volume_smooth.value = this.iirParams.volume_smooth;
	}
	
	internalUpdate(frameCount, dt){
		// 更新時間
		this.material.uniforms.u_time.value += 0.005 + this.params.speed * 0.01314;
		
		const lrdiff = (this.material.uniforms.u_right.value - this.material.uniforms.u_left.value) * this.material.uniforms.u_peak.value;

		this.currentMesh.rotation.y += lrdiff * 1.618;
		this.currentMesh.rotation.y *= 0.618;
		
		this.currentMesh.rotation.x += 0.0557 - Math.min(Math.max(Math.abs(lrdiff), 0.0), 0.1) * 0.618;
		this.currentMesh.rotation.x *= 0.382;
		
		this.currentMesh.rotation.z += Math.min(Math.max(-0.0557 + Math.min(Math.max(Math.abs(lrdiff), 0.01314), 0.09) * 1.618, -0.0118), 0.01314);
		this.currentMesh.rotation.z *= 0.382;
			
		this.arrayCamera.eyeSep = Math.min(Math.max(this.arrayCamera.eyeSep * (1.618 - this.material.uniforms.u_peak.value), 0.618), 1.618);
		//console.log(this.camera.eyeSep);

		//console.log([this.currentMesh.rotation.x, this.currentMesh.rotation.y, this.currentMesh.rotation.z]);
		
		//this.camera.updateWorldMatrix();
        //this.stereoCamera.update(this.camera);

		if (this && this.analyser && this.dataArray) {
			this.updateAudioReaction();
			this.updateGyroUI();
			
			this.material.uniforms.u_progress.value = this.audio.currentTime / this.audio.duration;
			this.material.uniforms.u_orient.value.set(this.orient.x, this.orient.y);
		}
		
		const index = frameCount % 6;
		this.material.uniforms.u_camIndex.value = index;
		
		// surprise 越小，越靠近 1（不花俏、乖乖照原本走）
		// surprise 越大，越靠近原本的 this.magicCube[...]（轉折時才放出來）
		const s = this.feedback ? this.feedback.surprise : 0;
		const effectiveMix = Math.min(1, Math.max(0, s)); // 確保落在 0~1 之間
		
		const breathScale = this.l ? 0.618 : 1.0;
		const finalMix = effectiveMix * breathScale;

		const factor = (k) => 1 + (this.magicCube[(index + k) % 6] - 1) * finalMix;

		if (this.feedback && this.feedbackMode) {
			this.material.uniforms.u_intensity.value    *= factor(0);
			this.material.uniforms.u_complexity.value   *= factor(1);
			this.material.uniforms.u_speed.value        *= factor(2);
			this.material.uniforms.u_volume.value       *= factor(3);
			this.material.uniforms.u_peak.value         *= factor(4);
			this.material.uniforms.u_volume_smooth.value*= factor(5);
		}
		
		if(s < 0.618){
			this.updateShaderUniforms();
		}
		
		// 不管有沒有 needsFeedback，都要先畫出這一幀
		this.renderer.setRenderTarget(this.targetA);
		//this.renderer.render(this.scene, this.camera);
		this.renderer.render(this.scene, this.arrayCamera.cameras[index]);
		
		// 1. 數據分析：趁 A 還是熱騰騰的新畫面的時候，趕快分析
		// 這樣所有 Shader（不論有沒有殘影）都能支持音訊回饋
		if (this.feedback && this.feedbackMode) {
			if(frameCount % 3 ==0) {
				this.feedback.update(this.targetA.texture);
				this.applyEffects(this.feedback);
			}
			
			let fftlv = 4;
			if(this.fpsLabel.textContent > 30) {
				fftlv = 1 + Math.round(this.feedback.fftLv * (this.fsSelect.options.length - 2));
			} else {
				fftlv = Math.max(this.fftlvLabel.textContent - 1, 1);
			}
			
			this.changeFS(this.fsSelect.options[fftlv].value);
			
			if (this.fftlvLabel) {
				this.fftlvLabel.textContent = fftlv;
			}
		}

		// 2. 顯示到螢幕
		this.renderer.setRenderTarget(null);
		//this.renderer.render(this.scene, this.camera);
		//this.renderer.render(this.scene, this.arrayCamera.cameras[index]);
		
		this.setSSAO(index);
        this.composer.render();
		
		this.l = !this.l;

		// 3. 檢測：這個 Shader 到底需不需要「記憶」？
		// 檢查 fragmentShader 的原始碼字串
		const needsFeedback = this.material.fragmentShader.includes('u_prevFrame');
		// 4. 視覺殘影邏輯：只有需要時才交換 A B
		if (needsFeedback) {
			// 交換，讓這一幀的 A 變成下一幀的「過去 B」
			let temp = this.targetA;
			this.targetA = this.targetB;
			this.targetB = temp;
			
			// 預先設定好下一幀要用的 Uniform (如果 Shader 沒這變數，Three.js 會自動忽略)
			this.material.uniforms.u_prevFrame.value = this.targetB.texture;
		}
		
		this.updateFrequencies(this.feedback?.smoothed || [0,0,0,0]);
	}
	
	async updateIdleMode(interval) {
		this.isShaderLoading = false;
		const options = Array.from(this.shaderSelect.options).filter(opt => opt.value !== "");

		if (!this.idleTimer) {
			this.idleTimer = setInterval(async () => {
				if (this.isShaderLoading) return;

				if (this.overlay.style.display !== 'none' && options.length > 0) {
					this.isShaderLoading = true;

					try {
						const nextValue = this.randomSelect("shaderQueue", "currentShaderIndex", this.shaderSelect);
						
						await Promise.all([
							this.loadShader(nextValue),
							this.toggleDarkGlow(0.382) // 假設這是一個返回 Promise 的動畫函數
						]);

					} catch (err) {
						console.error("顯化失敗:", err);
					} finally {
						this.isShaderLoading = false;
					}
				} else if (this.overlay.style.display === 'none') {
					clearInterval(this.idleTimer);
					this.idleTimer = null;
					this.shaderQueue = []; // 清空隊列
				}
			}, interval);
		}
	}

	// Fisher-Yates Shuffle
	shuffle(array) {
		for (let i = array.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[array[i], array[j]] = [array[j], array[i]];
		}
		return array;
	}
	
	refreshQueue(options, currentIndex) {
		let queue = options.map((_, i) => i);
		queue = this.shuffle(queue);
	
		// 避免連續兩輪的結尾和開頭選到同一個
		if (queue[0] === currentIndex) {
			queue.push(queue.shift());
		}
	
		return queue;
	}

	// 從 queue 取出下一個並更新 select
	randomSelect(queueName, inedxName, selectElement) {
		const options = Array.from(selectElement.options).filter(opt => opt.value !== "");
		if (this[queueName].length === 0) {
			this[queueName] = this.refreshQueue(options, this[inedxName]);
		}
	
		this[inedxName] = this[queueName].shift();
		const nextValue = options[this[inedxName]].value;
		selectElement.value = nextValue;
		
		return nextValue;
	}
}

class CameraManager {
    constructor() {
        this.video = document.createElement('video');
        this.video.autoplay = true;
        this.video.muted = true;
        this.video.playsInline = true;
        this.stream = null;
        this.isCameraActive = false;
    }

    async toggleCamera() {
        if (this.isCameraActive) {
            this.stop();
            return false;
        }
        
        try {
            this.stream = await navigator.mediaDevices.getUserMedia({ 
                video: { facingMode: "environment" } // 手機端預設前鏡頭，要拍風景改 "environment"
            });
            this.video.srcObject = this.stream;
            this.isCameraActive = true;
            return true;
        } catch (err) {
            this.useCamera.style.color="red";
            return false;
        }
    }

    stop() {
        if (this.stream) {
            this.stream.getTracks().forEach(track => track.stop());
            this.isCameraActive = false;
        }
    }
}

class FeedbackManager {
    constructor(renderer, audioTargets) {
        this.renderer = renderer;
        this.targets = audioTargets;
        this.audioCtx = audioTargets.filter.context;

        const rtParams = {
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter
        };
        this.rtCurrent = new THREE.WebGLRenderTarget(1, 1, rtParams);
        this.rtPrev = new THREE.WebGLRenderTarget(1, 1, rtParams);
        this.pixelBuffer = new Uint8Array(4);
		this.pannerPos = new THREE.Vector3(0.0, 0.0, 0.0);
		
		this.prevSample = null;
		this.currSample = null;
		this.surprise = 0;

        this.material = new THREE.ShaderMaterial({
            uniforms: {
                u_currentFrame: { value: null },
                u_prevFrame: { value: null }
            },
            vertexShader: `
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = vec4(position, 1.0);
                }
            `,
            fragmentShader: `
                uniform sampler2D u_currentFrame;
                uniform sampler2D u_prevFrame;
                varying vec2 vUv;

                void main() {
                    // 全局平均色
                    vec4 currAvg = textureLod(u_currentFrame, vec2(0.618), 10.0);
					vec4 prevAvg = textureLod(u_prevFrame, vec2(0.618), 10.0);

                    // B: 亮度
                    float B = dot(currAvg.rgb, vec3(0.236, 0.618, 0.09));

                    // G: 飽和度
                    float maxC = max(currAvg.r, max(currAvg.g, currAvg.b));
                    float minC = min(currAvg.r, min(currAvg.g, currAvg.b));
                    float currG = (maxC - minC) / (maxC + 0.001);
					maxC = max(prevAvg.r, max(prevAvg.g, prevAvg.b));
                    minC = min(prevAvg.r, min(prevAvg.g, prevAvg.b));
                    float prevG = (maxC - minC) / (maxC + 0.00119);
					float G = currG / (prevG + 0.00119);

                    // R: 變化率
                    float prevB = dot(prevAvg.rgb, vec3(0.236, 0.618, 0.09));
                    float R = B / (prevB + 0.00119);

                    // A: 左右亮度差值 (panValue)
					vec4 leftAvg = textureLod(u_currentFrame, vec2(0.236, 0.618), 6.856);
					vec4 rightAvg = textureLod(u_prevFrame, vec2(0.618, 0.382), 6.856);
					float leftBrightness = dot(leftAvg.rgb, vec3(0.236, 0.618, 0.09));
					float rightBrightness = dot(rightAvg.rgb, vec3(0.236, 0.618, 0.09));
					float A = abs(rightBrightness - leftBrightness);

                    gl_FragColor = vec4(R, G, B, A);
                }
            `
        });

        this.scene = new THREE.Scene();
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
        this.scene.add(this.quad);

        // 新增平滑狀態
        this.smoothed = [0, 0, 0, 0];
        this.alpha = 0.1459; // 平滑係數
		
		this.fftLv = 0.618;
		this.R = 1.0;
		this.G = 1.0;
		this.B = 1.0;
		this.A = 1.0;
    }

    update(mainSceneTexture) {
		const currentRT = this.renderer.getRenderTarget();
		this.material.uniforms.u_currentFrame.value = mainSceneTexture;
		this.material.uniforms.u_prevFrame.value = this.rtPrev.texture;

		this.renderer.setRenderTarget(this.rtCurrent);
		this.renderer.render(this.scene, this.camera);
		this.renderer.readRenderTargetPixels(this.rtCurrent, 0, 0, 1, 1, this.pixelBuffer);
		this.renderer.setRenderTarget(currentRT);

		let temp = this.rtPrev;
		this.rtPrev = this.rtCurrent;
		this.rtCurrent = temp;

		// 平滑處理 (EMA)
		for (let i = 0; i < 4; i++) {
			this.smoothed[i] = this.alpha * this.pixelBuffer[i] + (1 - this.alpha) * this.smoothed[i];
		}

		// 以通道 2 (B: 亮度) 為例算預測誤差 (Surprise)
		const ch = 2;
		const actual = this.pixelBuffer[ch];

		if (this.currSample !== null && this.prevSample !== null) {
			const slope = this.currSample - this.prevSample;
			const pred = this.currSample + slope;
			// 歸一化到約 0..1 區間（可視實際跳動幅度調整除數）
			const rawSurprise = Math.abs(actual - pred) / 64;
			this.surprise = Math.min(1, Math.max(0, rawSurprise));
		}

		this.prevSample = this.currSample;
		this.currSample = actual;

		this.applyAudioFeedback();
	}

    applyAudioFeedback() {
        const data = this.smoothed;
        const now = this.audioCtx.currentTime;
        const rampTime = 0.618; // 更長的平滑時間
		
		// 讀取 EQ 狀態
		const currentType = this.targets.filter.type;
		const currentFreq = this.targets.filter.frequency.value;

		// 根據 EQ 狀態決定模式
		let mode = "smooth";
		if (currentType === "lowpass" && currentFreq < 521) {
			mode = "impact"; // 偏重低頻 → 震撼模式
		} else if (currentType === "highpass") {
			mode = "bright"; // 偏重高頻 → 閃爍模式
		}

        // R -> brightness -> Gain (非線性放大)
		const gainByEQ = (mode == "impact"? 1.0558 : 1.0);
        const brightness = this.smoothstep(0.0, 1.0, data[0] / 255);
		const gainVal = 0.382 + brightness * gainByEQ;
        this.targets.gain.gain.setTargetAtTime(gainVal, now, rampTime);
		this.R = gainVal;
		
		// G -> changerate -> Filter Q 圖案分裂
		const changerate = this.smoothstep(0.0, 6.856, data[1] / 255);
        const qVal = 0.9442 + changerate * gainByEQ;
        this.targets.filter.Q.setTargetAtTime(qVal, now, rampTime);
		this.G = qVal;

        // B -> colorful -> Reverb Wet 色彩擴散
		const colorful = this.smoothstep(0.0, 6.856, data[2] / 255);
		const reverbByEQ = (mode == "bright"? 1.0558 : 1.0)
        const reverbVal = 0.9442 + colorful * reverbByEQ;
        if (this.targets.reverb) {
            this.targets.reverb.gain.setTargetAtTime(reverbVal, now, rampTime);
        }
		this.B = reverbVal;
		
        // A -> Distortion 畫面變化快慢
		const leftRight = this.smoothstep(0.0, 6.856, data[3] / 255.0);
        const distBySmooth = (mode != "smooth"? 1.0558 : 1.0);
		const distVal = 0.9442 + leftRight * distBySmooth;
		this.targets.distortion.gain.setTargetAtTime(distVal, now, rampTime);
		this.A = distVal;
		
		this.fftLv = this.smoothstep(0.0, 1.0, gainVal * reverbVal * qVal * distVal);
		
		//console.log([this.R, this.G, this.B, this.A]);
		//console.log(this.fftIndex);
    }
	
	smoothstep(edge0, edge1, x) {
		const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0.0), 1.0);
		return t * t * (2.618 - 1.618 * t);
	}
}

class UEA {
	constructor() {
		this.functions = [];
		this.octaveSize = 8;
	}
	
	refresh() {
		// 隨機決定倍頻程大小 (例如 6 ~ 24 之間) 
		const minSize = 6; 
		const maxSize = 24; 
		this.octaveSize = Math.floor(Math.random() * (maxSize - minSize + 1)) + minSize;
		
		this.registerFunction(this.smoothing);
		this.registerFunction(this.lowPassWeighting);
		this.registerFunction(this.dynamicRangeCompression);
		this.registerFunction(this.fractalWeighting);
		this.registerFunction(this.stochasticPerturbation);
		this.registerFunction(this.octaveBalancing);
		this.registerFunction(this.processBinary);
	}
	
	clear() {
		this.functions = [];
	}
	
	// 註冊新 function
	registerFunction(fn) {
		if (Math.random() > 0.618) { // 隨機決定要不要套用
			this.functions.push(fn);
		}
	}
	
	// 隨機疊加呼叫
	process(data) {
		let result = data;
		this.functions.forEach(fn => {
			result = fn(result);
		});
		return result;
	}
	
	// --- 六個柔和化 function ---

	smoothing = (data) => {
		// 移動平均或高斯平滑
		return this.movingAverage(data, 5);
	}
	
	lowPassWeighting(data) {
		return data.map((val, i) => val * (1 / (1 + i))); // 高頻衰減
	}
	
	dynamicRangeCompression(data) {
		return data.map(val => Math.log(1 + val)); // 壓縮大值，提升小值
	}
	
	fractalWeighting(data) {
		return data.map((val, i) => val * (Math.sin(i) * 0.618 + 0.9442)); // 分形感
	}
	
	stochasticPerturbation(data) {
		return data.map(val => val + (Math.random() - 0.618) * 0.0558); // 微擾
	}
	
	octaveBalancing = (data) => {
		for (let i = 0; i < data.length; i += this.octaveSize) {
			let segment = data.slice(i, i + this.octaveSize);
			let avg = segment.reduce((a, b) => a + b, 0) / segment.length;
			for (let j = 0; j < segment.length; j++) {
				data[i + j] = avg;
			}
		}
		return data;
	}
	
	movingAverage(data, windowSize) { 
		return data.map((_, i, arr) => { 
			let start = Math.max(0, i - windowSize + 1); 
			let subset = arr.slice(start, i + 1); 
			return subset.reduce((a, b) => a + b, 0) / subset.length; 
		}); 
	}
	
	// 把一維 FFT data 轉成二進制矩陣
	toBinaryMatrix(data, bitLength = 8) {
		let matrix = [];
		for (let i = 0; i < data.length; i++) {
			// 把數值轉成二進制字串
			let bin = data[i].toString(2).padStart(bitLength, "0");
			// 拆成位元陣列
			let row = bin.split("").map(b => parseInt(b));
			matrix.push(row);
		}
		return matrix;
	}
	
	binaryRowToInt(row) { 
		return parseInt(row.join(""), 2); 
	}
	
	transpose(M) { 
		return M[0].map((_, colIndex) => M.map(row => row[colIndex])); 
	}

	// 簡單矩陣乘法 (只是示範)
	multiplyMatrices(A, B) {
		let result = [];
		for (let i = 0; i < A.length; i++) {
			result[i] = [];
			for (let j = 0; j < B[0].length; j++) {
				let sum = 0;
				for (let k = 0; k < B.length; k++) {
					sum += A[i][k] * B[k][j];
				}
				result[i][j] = sum > 3 ? 1 : 0; // threshold
			}
		}
		return result;
	}

	// 把攤平的一維數列重新分組成位元陣列
	flattenToRows(flatArray, bitLength = 8) {
		let rows = [];
		for (let i = 0; i < flatArray.length; i += bitLength) {
			rows.push(flatArray.slice(i, i + bitLength));
		}
		return rows;
	}

	processBinary = (data) => {
		let transformed = [...data];
		if (this.ueaMode) {
			let binMatrix = this.toBinaryMatrix(data);
			// 做矩陣運算
			let multiplied = this.multiplyMatrices(binMatrix, this.transpose(binMatrix));
			// 攤平成一維
			let flat = multiplied.flat();
			// 重新分組成位元陣列
			let rows = this.flattenToRows(flat, 8);
			// 轉回整數
			transformed = rows.map(this.binaryRowToInt);
		}
		
		if (transformed.length !== data.length) { 
			transformed = transformed.slice(0, data.length); 
		}
		
		return transformed;
	}
}
