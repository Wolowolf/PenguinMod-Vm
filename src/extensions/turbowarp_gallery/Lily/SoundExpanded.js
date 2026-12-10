/* eslint-disable */
// Desktop fork (docs/EXTENSION-ROADMAP.md step 3): the TurboWarp gallery's Lily/SoundExpanded.js as its build makes it, moved into
// the VM as a built-in extension.
// Desktop fork (section 372): merged with SharkPool's Tune Shark V3 (removed). Everything works on the sprite's own sounds
// (its sound bank, shared by its clones): Tune Shark's per-sound pause, reverse, overlap, "when sound starts / stops",
// sound analysis, crop / join and audio effects, rebuilt on the browser's audio nodes instead of the Pizzicato library.
// Sound Expanded's blocks that copied built-in Sound blocks are gone ("start sound from", "play sound from ... until done",
// "stop sound", "length"), and "start looping from" (the loop region block with end 0 does it).
// It runs inside a function that gives it the gallery's Scratch object (extension-support/desktop-gallery-extension.js)
// and hides the names a bundler would act on (require, module, exports, define, global, process, Buffer, setImmediate, __dirname, __filename): they are undefined, as in the gallery's <script>.
const pmMathUtil = require('../../../util/math-util'); // Desktop fork (section 297): the shared clamp
const pmSoundBlocks = require('../../../blocks/scratch3_sound'); // Desktop fork (section 306): the sound blocks' sound lookup
const pmImage = require('../../../util/image-util'); // Desktop fork (section 298): the shared picture helpers
// Desktop fork (section 351): defined once for the interpreter and the compiler (src/blocks/shared/ext-plain.js)
const SharedBlocks = require('../../../blocks/shared');
module.exports = require('../../../extension-support/desktop-gallery-extension')(function (Scratch, require, module, exports, define, global, process, Buffer, setImmediate, __dirname, __filename) {
// Name: Sound Expanded
// Description: Adds more sound-related blocks.
// ID: lmsSoundExpanded
// By: LilyMakesThings <https://scratch.mit.edu/users/LilyMakesThings/>
// License: MIT AND LGPL-3.0

/* generated l10n code */Scratch.translate.setup({"de":{"_Sound Expanded":"Klänge Erweitert"},"fi":{"_Sound Expanded":"Laajennettu ääni","_[ATTRIBUTE] of [SOUND]":"äänen [SOUND] [ATTRIBUTE]","_change project volume by [VALUE]":"lisää projektin äänenvoimakkuutta arvolla [VALUE]","_channels":"kanavat","_effect [EFFECT] of [TARGET]":"hahmon [TARGET] tehoste [EFFECT]","_end looping [SOUND]":"älä soita ääntä [SOUND] silmukassa","_pan":"panoroi vasen/oikea","_pause all sounds":"keskeytä kaikki äänet","_pitch":"sävelkorkeus","_play sound [SOUND] from [START] to [END] seconds until done":"soita ääni [SOUND] [START] – [END] s:n alueelta loppuun","_project volume":"projektin äänenvoimakkuus","_resume all sounds":"jatka kaikkia ääniä","_sample rate":"näytteenottotaajuus","_set project volume to [VALUE]%":"aseta projektin äänenvoimakkuudeksi [VALUE] %","_start looping [SOUND]":"soita [SOUND] silmukassa","_start looping [SOUND] loop region [START] to [END] seconds":"soita [SOUND] silmukassa [START] – [END] s:n alueelta","_start sound [SOUND] from [START] to [END] seconds":"soita ääni [SOUND] [START] – [END] s:n alueelta"},"it":{"_Sound Expanded":"Suoni Plus","_[ATTRIBUTE] of [SOUND]":"[ATTRIBUTE] di [SOUND]","_change project volume by [VALUE]":"cambia volume del progetto di [VALUE]","_channels":"canali","_effect [EFFECT] of [TARGET]":"effetto [EFFECT] di [TARGET]","_end looping [SOUND]":"termina loop di [SOUND]","_pause all sounds":"metti in pausa tutti i suoni","_play sound [SOUND] from [START] to [END] seconds until done":"riproduci suono [SOUND] da [START] a [END] secondi fino alla fine","_project volume":"volume del progetto","_resume all sounds":"riprendi tutti i suoni","_sample rate":"frequenza campionamento","_set project volume to [VALUE]%":"imposta volume del progetto a [VALUE]%","_start looping [SOUND]":"inizia loop di [SOUND]","_start looping [SOUND] loop region [START] to [END] seconds":"inizia loop [SOUND] regione da [START] a [END] secondi","_start sound [SOUND] from [START] to [END] seconds":"riproduci suono [SOUND] da [START] a [END] secondi"},"ja":{"_Sound Expanded":"サウンド拡張","_[ATTRIBUTE] of [SOUND]":"[SOUND]の[ATTRIBUTE]","_change project volume by [VALUE]":"プロジェクトの音量を[VALUE]ずつ変える","_channels":"チャンネル数","_dataURI":"データURL","_effect [EFFECT] of [TARGET]":"[TARGET]の[EFFECT]の効果量","_end looping [SOUND]":"[SOUND]のループを止める","_pan":"パン","_pause all sounds":"すべての音を一時停止する","_pitch":"ピッチ","_play sound [SOUND] from [START] to [END] seconds until done":"終わるまで[SOUND]の音を[START]秒から[END]秒まで鳴らす","_project volume":"プロジェクトの音量","_resume all sounds":"すべての音を再開する","_sample rate":"サンプルレート","_set project volume to [VALUE]%":"プロジェクトの音量を[VALUE]%にする","_start looping [SOUND]":"[SOUND]をループ再生する","_start looping [SOUND] loop region [START] to [END] seconds":"[SOUND]のループを[START]秒から[END]秒の範囲で行う","_start sound [SOUND] from [START] to [END] seconds":"[SOUND]の音を[START]秒から[END]秒まで鳴らす"},"ko":{"_Sound Expanded":"소리 확장","_[ATTRIBUTE] of [SOUND]":"[SOUND]의 [ATTRIBUTE]","_change project volume by [VALUE]":"프로젝트의 음량을 [VALUE]만큼 바꾸기 ","_channels":"채널 수","_effect [EFFECT] of [TARGET]":"[TARGET]의 [EFFECT]효과","_end looping [SOUND]":"[SOUND] 반복 멈추기","_pan":"소리 좌우 위치","_pause all sounds":"모든 소리 일시정지하기","_pitch":"음 높이","_play sound [SOUND] from [START] to [END] seconds until done":"소리 [SOUND]을(를) [START]초부터 끝나기 [END]초 전까지 재생하기","_project volume":"프로젝트의 음량","_resume all sounds":"모든 소리 재시작하기","_sample rate":"샘플레이트","_set project volume to [VALUE]%":"프로젝트의 음량을 [VALUE]% 로 정하기","_start looping [SOUND]":"[SOUND] 반복 재생하기","_start looping [SOUND] loop region [START] to [END] seconds":"소리 [SOUND]을(를) [START]초부터 [END]초까지의 구간에서 반복 재생하기 ","_start sound [SOUND] from [START] to [END] seconds":"소리 [SOUND]을(를) [START]초부터 [END]초까지 재생하기"},"nb":{"_Sound Expanded":"Lyd Utvidet"},"nl":{"_Sound Expanded":"Geluid+","_[ATTRIBUTE] of [SOUND]":"[ATTRIBUTE] van [SOUND]","_change project volume by [VALUE]":"verander projectvolume met [VALUE]","_channels":"kanalen","_effect [EFFECT] of [TARGET]":"effect [EFFECT] van [TARGET]","_end looping [SOUND]":"stop met herhalen van [SOUND]","_pan":"kanaal links/rechts","_pause all sounds":"pauzeer alle geluiden","_pitch":"toonhoogte","_play sound [SOUND] from [START] to [END] seconds until done":"start geluid [SOUND] vanaf [START] tot [END] seconden en wacht","_project volume":"projectvolume","_resume all sounds":"hervat alle geluiden","_sample rate":"bemonsteringsfrequentie (sample rate)","_set project volume to [VALUE]%":"zet projectvolume op [VALUE]%","_start looping [SOUND]":"herhaal [SOUND]","_start looping [SOUND] loop region [START] to [END] seconds":"herhaal [SOUND] met herhaalregio [START] tot [END] seconden","_start sound [SOUND] from [START] to [END] seconds":"start geluid [SOUND] vanaf [START] tot [END] seconden"},"ru":{"_Sound Expanded":"Расширенный Звук","_[ATTRIBUTE] of [SOUND]":"[ATTRIBUTE] звука [SOUND]","_change project volume by [VALUE]":"изменить звук проекта на [VALUE]","_channels":"каналы","_dataURI":"Хранилище Данных","_effect [EFFECT] of [TARGET]":"эффект [EFFECT] цели [TARGET]","_end looping [SOUND]":"закончить повторение [SOUND]","_pan":"Пан","_pause all sounds":"приостановить все звуки","_pitch":"Высота","_play sound [SOUND] from [START] to [END] seconds until done":"играть звук [SOUND] с [START] до [END] секунд и ждать","_project volume":"звук проекта","_resume all sounds":"продолжить все звуки","_sample rate":"частота дискретизации","_set project volume to [VALUE]%":"задать звук проекта на [VALUE]%","_start looping [SOUND]":"начать повторять [SOUND]","_start looping [SOUND] loop region [START] to [END] seconds":"начать повторять [SOUND] регион повторения [START] к [END] секундам","_start sound [SOUND] from [START] to [END] seconds":"начать звук [SOUND] с [START] до [END] секунд"},"tr":{"_Sound Expanded":"Genişletilmiş Ses"},"uk":{"_Sound Expanded":"Звук+","_[ATTRIBUTE] of [SOUND]":"[ATTRIBUTE] звуку [SOUND]","_change project volume by [VALUE]":"змінити гучність проєкту на [VALUE]","_channels":"канали","_effect [EFFECT] of [TARGET]":"ефект [EFFECT] з [TARGET]","_end looping [SOUND]":"припинити повторювати [SOUND]","_pan":"панорама","_pause all sounds":"призупинити всі звуки","_pitch":"висота","_play sound [SOUND] from [START] to [END] seconds until done":"відтворити звук [SOUND] з [START] по [END] секунду до кінця","_project volume":"гучність проєкту","_resume all sounds":"продовжити відтворювати звуки","_sample rate":"частота дискретизації","_set project volume to [VALUE]%":"встановити гучність проєкту [VALUE]%","_start looping [SOUND]":"грати [SOUND] на повторі","_start looping [SOUND] loop region [START] to [END] seconds":"відтворити звук [SOUND] на повторі з [START] до [END] секунди","_start sound [SOUND] from [START] to [END] seconds":"відтворити звук [SOUND] з [START] по [END] секунду"},"zh-cn":{"_Sound Expanded":"声音积木扩展","_[ATTRIBUTE] of [SOUND]":"[SOUND]的[ATTRIBUTE]","_change project volume by [VALUE]":"将作品音量增加[VALUE]","_channels":"声道数","_dataURI":"dataURL","_effect [EFFECT] of [TARGET]":"[TARGET]的音效[EFFECT]","_end looping [SOUND]":"停止循环播放[SOUND]","_pan":"左右平衡","_pause all sounds":"暂停所有声音","_pitch":"音调","_play sound [SOUND] from [START] to [END] seconds until done":"播放[SOUND]的第[START]到[END]秒直到结束","_project volume":"作品音量","_resume all sounds":"继续所有声音","_sample rate":"采样率","_set project volume to [VALUE]%":"将作品音量设为[VALUE]%","_start looping [SOUND]":"循环播放[SOUND]","_start looping [SOUND] loop region [START] to [END] seconds":"循环播放[SOUND]的第[START]到[END]秒","_start sound [SOUND] from [START] to [END] seconds":"播放[SOUND]的第[START]到[END]秒"}});/* end generated l10n code */(function (Scratch) {
  "use strict";

  const vm = Scratch.vm;
  const runtime = vm.runtime;
  const Cast = Scratch.Cast;
  const soundCategory = runtime.ext_scratch3_sound;
  const clamp = (value, min, max) => pmMathUtil.clamp(value, min, max);

  // Desktop fork (section 351): the shared definitions' functions, made once
  const pmSharedBlocks = SharedBlocks.interpreterBlocks(Scratch.vm.runtime);

  // Desktop fork (section 372): the data a "when sound" script was started with
  const SOUND_EVENT = Symbol("lmsSoundExpandedEvent");
  const rawConnect = AudioNode.prototype.connect;
  const rawDisconnect = AudioNode.prototype.disconnect;

  // the per-sound effects, in the order a sound goes through them
  const EFFECT_ORDER = [
    "DISTORTION", "FUZZ", "BITCRUSH", "HIGHPASS", "LOWPASS", "EQUALIZER", "COMPRESSOR",
    "TREMOLO", "FLANGER", "DELAY", "REVERB", "PAN", "PAN3D",
  ];
  // dry / wet levels of a mix from 0 to 1, as Tune Shark's effects had them
  const dryLevel = (mix) => (mix <= 0.5 ? 1 : 1 - (mix - 0.5) * 2);
  const wetLevel = (mix) => (mix >= 0.5 ? 1 : mix * 2);
  const overdriveCurve = (ctx, amount) => {
    const length = ctx.sampleRate;
    const curve = new Float32Array(length);
    const deg = Math.PI / 180;
    for (let i = 0; i < length; i++) {
      const x = (2 * i) / length - 1;
      curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  };

  // one effect: input -> ... -> output; set(values) changes it while it plays, dispose() frees it
  const makeEffect = (type, ctx) => {
    const input = ctx.createGain();
    const output = ctx.createGain();
    const nodes = [input, output];
    const sources = [];
    const node = (made) => {
      nodes.push(made);
      return made;
    };
    // input -> dry -> output, input -> wet chain -> wet -> output
    const mixer = () => {
      const dry = node(ctx.createGain());
      const wet = node(ctx.createGain());
      input.connect(dry);
      dry.connect(output);
      wet.connect(output);
      return {
        wet,
        set: (mix) => {
          mix = clamp(mix, 0, 1);
          dry.gain.value = dryLevel(mix);
          wet.gain.value = wetLevel(mix);
        },
      };
    };
    const effect = { input, output, values: null };
    switch (type) {
      case "PAN": {
        const pan = node(ctx.createStereoPanner());
        input.connect(pan);
        pan.connect(output);
        effect.set = (v) => (pan.pan.value = clamp(v.pan, -1, 1));
        break;
      }
      case "PAN3D": {
        const panner = node(ctx.createPanner());
        input.connect(panner);
        panner.connect(output);
        effect.set = (v) => panner.setPosition(v.x, v.y, v.z);
        break;
      }
      case "DISTORTION": {
        const shaper = node(ctx.createWaveShaper());
        input.connect(shaper);
        shaper.connect(output);
        effect.set = (v) => (shaper.curve = overdriveCurve(ctx, Math.max(0, v.gain) * 100));
        break;
      }
      case "REVERB": {
        const mix = mixer();
        const convolver = node(ctx.createConvolver());
        input.connect(convolver);
        convolver.connect(mix.wet);
        effect.set = (v) => {
          mix.set(v.mix);
          const time = clamp(v.time, 0.0001, 10);
          const decay = clamp(v.decay, 0.0001, 10);
          const length = Math.max(1, Math.round(ctx.sampleRate * time));
          const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
          for (let c = 0; c < 2; c++) {
            const data = impulse.getChannelData(c);
            for (let i = 0; i < length; i++) {
              data[i] = (runtime.pmRandom() * 2 - 1) * Math.pow(1 - i / length, decay);
            }
          }
          convolver.buffer = impulse;
        };
        break;
      }
      case "DELAY": {
        const mix = mixer();
        const delay = node(ctx.createDelay(1));
        const feedback = node(ctx.createGain());
        input.connect(delay);
        delay.connect(feedback);
        feedback.connect(delay);
        delay.connect(mix.wet);
        effect.set = (v) => {
          mix.set(v.mix);
          delay.delayTime.value = clamp(v.time, 0, 1);
          feedback.gain.value = clamp(v.feedback, 0, 0.95);
        };
        break;
      }
      case "TREMOLO": {
        const mix = mixer();
        const tremolo = node(ctx.createGain());
        const shaper = node(ctx.createWaveShaper());
        const lfo = node(ctx.createOscillator());
        tremolo.gain.value = 0;
        lfo.connect(shaper);
        shaper.connect(tremolo.gain);
        input.connect(tremolo);
        tremolo.connect(mix.wet);
        lfo.start(0);
        sources.push(lfo);
        effect.set = (v) => {
          mix.set(v.mix);
          lfo.frequency.value = clamp(v.speed, 0, 20);
          shaper.curve = new Float32Array([1 - clamp(v.depth, 0, 1), 1]);
        };
        break;
      }
      case "FUZZ": {
        const mix = mixer();
        const bands = [
          ["lowpass", 147],
          ["bandpass", 587],
          ["bandpass", 2490],
          ["highpass", 4980],
        ].map(([kind, frequency]) => {
          const filter = node(ctx.createBiquadFilter());
          filter.type = kind;
          filter.frequency.value = frequency;
          filter.Q.value = 0.7071;
          const shaper = node(ctx.createWaveShaper());
          input.connect(filter);
          filter.connect(shaper);
          shaper.connect(mix.wet);
          return shaper;
        });
        effect.set = (v) => {
          mix.set(v.mix);
          [v.lowGain, v.midLowGain, v.midHighGain, v.highGain].forEach((gain, i) => {
            bands[i].curve = overdriveCurve(ctx, clamp(gain, 0, 1) * 150);
          });
        };
        break;
      }
      case "BITCRUSH": {
        // a script processor as in Tune Shark (the browser has no node that holds samples); now in stereo
        const crusher = node(ctx.createScriptProcessor(4096, 2, 2));
        const state = { bits: 4, hold: 1, counter: 0, last: [0, 0] };
        crusher.onaudioprocess = (event) => {
          const inBuffer = event.inputBuffer;
          const outBuffer = event.outputBuffer;
          const step = Math.pow(0.5, state.bits - 1);
          let counter = state.counter;
          for (let c = 0; c < outBuffer.numberOfChannels; c++) {
            const inData = inBuffer.getChannelData(Math.min(c, inBuffer.numberOfChannels - 1));
            const outData = outBuffer.getChannelData(c);
            let last = state.last[c] || 0;
            counter = state.counter;
            for (let i = 0; i < inData.length; i++) {
              counter += 1;
              if (counter >= state.hold) {
                counter -= state.hold;
                last = Math.floor(inData[i] / step) * step;
              }
              outData[i] = last;
            }
            state.last[c] = last;
          }
          state.counter = counter;
        };
        input.connect(crusher);
        crusher.connect(output);
        effect.set = (v) => {
          state.bits = Math.max(1, v.bits);
          state.hold = Math.max(1, v.frequency / ctx.sampleRate);
        };
        break;
      }
      case "HIGHPASS":
      case "LOWPASS": {
        const filter = node(ctx.createBiquadFilter());
        filter.type = type === "HIGHPASS" ? "highpass" : "lowpass";
        input.connect(filter);
        filter.connect(output);
        effect.set = (v) => {
          filter.frequency.value = clamp(v.frequency, 10, 22050);
          filter.Q.value = clamp(v.peak, 0.0001, 1000);
        };
        break;
      }
      case "FLANGER": {
        const mix = mixer();
        const feedIn = node(ctx.createGain());
        const delay = node(ctx.createDelay(1));
        const lfo = node(ctx.createOscillator());
        const depth = node(ctx.createGain());
        const feedback = node(ctx.createGain());
        input.connect(feedIn);
        feedIn.connect(delay);
        feedIn.connect(mix.wet);
        delay.connect(mix.wet);
        delay.connect(feedback);
        feedback.connect(feedIn);
        lfo.connect(depth);
        depth.connect(delay.delayTime);
        lfo.start(0);
        sources.push(lfo);
        const scale = (value, min, max) => min + clamp(value, 0, 1) * (max - min);
        effect.set = (v) => {
          mix.set(v.mix);
          delay.delayTime.value = scale(v.time, 0.001, 0.02);
          lfo.frequency.value = scale(v.speed, 0.5, 5);
          depth.gain.value = scale(v.depth, 0.0005, 0.005);
          feedback.gain.value = scale(v.feedback, 0, 0.8);
        };
        break;
      }
      case "COMPRESSOR": {
        const compressor = node(ctx.createDynamicsCompressor());
        input.connect(compressor);
        compressor.connect(output);
        effect.set = (v) => {
          compressor.threshold.value = clamp(v.threshold, -100, 0);
          compressor.knee.value = clamp(v.knee, 0, 40);
          compressor.ratio.value = clamp(v.ratio, 1, 20);
          compressor.attack.value = clamp(v.attack, 0, 1);
          compressor.release.value = clamp(v.release, 0, 1);
        };
        break;
      }
      case "EQUALIZER": {
        const band = (kind) => {
          const filter = node(ctx.createBiquadFilter());
          filter.type = kind;
          const gain = node(ctx.createGain());
          input.connect(filter);
          filter.connect(gain);
          gain.connect(output);
          return { filter, gain };
        };
        const low = band("lowpass");
        const mid = band("bandpass");
        const high = band("highpass");
        const level = (db) => Math.pow(10, clamp(db, -40, 15) / 20);
        effect.set = (v) => {
          const lowCut = clamp(v.cutoffLow, 10, 22050);
          const highCut = clamp(v.cutoffHigh, 10, 22050);
          low.filter.frequency.value = lowCut;
          high.filter.frequency.value = highCut;
          mid.filter.frequency.value = 0.707 * (lowCut + highCut);
          low.gain.gain.value = level(v.low);
          mid.gain.gain.value = level(v.mid);
          high.gain.gain.value = level(v.high);
        };
        break;
      }
    }
    effect.dispose = () => {
      for (const source of sources) {
        try {
          source.stop();
        } catch {}
      }
      for (const made of nodes) rawDisconnect.call(made);
    };
    return effect;
  };

  // the settings of one sound of a sprite (shared by its clones, like the sound's player)
  class SoundFx {
    constructor(ctx) {
      this.ctx = ctx;
      // input (volume) -> attack -> effects -> tap (frequency data) -> output -> the sound's effect chain
      this.input = ctx.createGain();
      this.attackNode = ctx.createGain();
      this.tap = ctx.createGain();
      this.output = ctx.createGain();
      rawConnect.call(this.input, this.attackNode);
      rawConnect.call(this.tap, this.output);
      // made with the settings, so "frequency data" has data from the first reading on
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.8;
      rawConnect.call(this.tap, this.analyser);
      this.effects = Object.create(null);
      this.reset();
    }
    reset() {
      for (const type in this.effects) this.effects[type].dispose();
      this.effects = Object.create(null);
      this.input.gain.value = 1;
      this.attackNode.gain.cancelScheduledValues(0);
      this.attackNode.gain.value = 1;
      this.volume = 1;
      this.rate = 1;
      this.attack = 0;
      this.reversed = false;
      this.overlap = false;
      this.paused = false;
      this.pausedAt = 0;
      this.pausedLoop = null;
      this.wire();
    }
    wire() {
      rawDisconnect.call(this.attackNode);
      let last = this.attackNode;
      for (const type of EFFECT_ORDER) {
        const effect = this.effects[type];
        if (!effect) continue;
        rawDisconnect.call(effect.output);
        rawConnect.call(last, effect.input);
        last = effect.output;
      }
      rawConnect.call(last, this.tap);
    }
    setEffect(type, values) {
      let effect = this.effects[type];
      if (!effect) {
        effect = makeEffect(type, this.ctx);
        this.effects[type] = effect;
        effect.set(values);
        effect.values = values;
        this.wire();
        return;
      }
      // the same settings again: nothing to remake (a reverb would get a new impulse)
      if (JSON.stringify(effect.values) === JSON.stringify(values)) return;
      effect.set(values);
      effect.values = values;
    }
    removeEffect(type) {
      const effect = this.effects[type];
      if (!effect) return;
      delete this.effects[type];
      effect.dispose();
      this.wire();
    }
    frequencyData() {
      const data = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(data);
      return data;
    }
  }

  // a source node of a player sends its sound through the sound's settings; the player's later connect / disconnect
  // calls move only the settings' output
  const routeThrough = (sourceNode, fx, destination) => {
    rawDisconnect.call(sourceNode);
    rawConnect.call(sourceNode, fx.input);
    rawDisconnect.call(fx.output);
    if (destination) rawConnect.call(fx.output, destination);
    sourceNode.connect = function (to) {
      rawDisconnect.call(fx.output);
      return rawConnect.call(fx.output, to);
    };
    // the player disconnects only to reconnect or to drop the node: the node keeps feeding the settings
    sourceNode.disconnect = function () {};
  };
  const playerDestination = (player) => {
    if (!player.target) return null;
    return player.volumeEffect ? player.volumeEffect.getInputNode() : player.target.getInputNode();
  };

  // reversed copies of decoded sounds; the sound itself is never changed (the editor and other sprites share it)
  const reversedBuffers = new WeakMap();
  const reversedBuffer = (buffer, ctx) => {
    let reversed = reversedBuffers.get(buffer);
    if (!reversed) {
      reversed = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = reversed.getChannelData(c);
        data.set(buffer.getChannelData(c));
        data.reverse();
      }
      reversedBuffers.set(buffer, reversed);
    }
    return reversed;
  };

  // where a playing player is in its sound, in seconds (from when its source node started)
  const playerPosition = (player) => {
    const fx = player.pmFx;
    if (fx && fx.paused) return fx.pausedAt;
    const source = player.outputNode;
    if (!player.isPlaying || !source || source.pmStartedAt === undefined || !source.buffer) return 0;
    const duration = source.buffer.duration;
    let time = source.pmOffset + (source.context.currentTime - source.pmStartedAt) * source.playbackRate.value;
    if (source.loop) {
      const loopStart = source.loopStart || 0;
      const loopEnd = source.loopEnd > 0 ? source.loopEnd : duration;
      if (time > loopEnd && loopEnd > loopStart) time = loopStart + ((time - loopStart) % (loopEnd - loopStart));
    }
    return clamp(time, 0, duration);
  };

  // what every player of the audio engine does differently once this extension is loaded (patched once)
  const beforePlay = (player) => {
    const fx = player.pmFx;
    if (!fx) return;
    fx.paused = false;
    // overlapping: the playing sound goes on by itself, the player starts the sound again next to it
    if (fx.overlap && player.isPlaying && !player.isStarting) {
      const taken = player.take();
      taken.finished().then(() => taken.dispose());
    }
  };
  const afterPlay = (player) => {
    const fx = player.pmFx;
    if (!fx || !(fx.attack > 0)) return;
    const gain = fx.attackNode.gain;
    const now = fx.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0, now);
    gain.linearRampToValueAtTime(1, now + fx.attack);
  };
  const patchPlayers = (proto) => {
    if (proto.pmSoundExpanded) return;
    proto.pmSoundExpanded = true;
    const { _createSource, play, setPlaybackRate } = proto;
    proto._createSource = function () {
      const fx = this.pmFx;
      const buffer = this.buffer;
      if (fx && fx.reversed && buffer) this.buffer = reversedBuffer(buffer, this.audioEngine.audioContext);
      try {
        _createSource.call(this);
      } finally {
        this.buffer = buffer;
      }
      const source = this.outputNode;
      const start = source.start;
      source.start = function (when, offset) {
        source.pmStartedAt = source.context.currentTime;
        source.pmOffset = typeof offset === "number" ? offset : 0;
        return start.apply(source, arguments);
      };
      if (fx) routeThrough(source, fx, playerDestination(this));
    };
    proto.play = function (startSeconds) {
      beforePlay(this);
      const result = play.call(this, startSeconds);
      afterPlay(this);
      return result;
    };
    // the sound's own pitch multiplies the rate the sprite's pitch effect gives
    proto.setPlaybackRate = function (value) {
      this.pmBaseRate = value;
      return setPlaybackRate.call(this, value * (this.pmFx ? this.pmFx.rate : 1));
    };
  };

  class SoundExpanded {
    constructor() {
      this._followed = new WeakSet();
      // players of every sprite (and of sprites made later) are patched and followed for "when sound"
      const engine = runtime.audioEngine;
      if (engine) {
        const { decodeSoundPlayer, createBank } = engine;
        engine.decodeSoundPlayer = function () {
          return decodeSoundPlayer.apply(this, arguments).then((player) => {
            patchPlayers(Object.getPrototypeOf(player));
            return player;
          });
        };
        const follow = (bank) => this._followBank(bank);
        engine.createBank = function () {
          const bank = createBank.apply(this, arguments);
          follow(bank);
          return bank;
        };
        for (const target of runtime.targets) {
          if (target.sprite && target.sprite.soundBank) this._followBank(target.sprite.soundBank);
        }
      }
      // like the sprites' sound effects, the sounds' settings start over with the green flag and the stop sign
      const resetAll = () => {
        for (const target of runtime.targets) {
          const bank = target.sprite && target.sprite.soundBank;
          if (!bank || !bank.pmSoundFx) continue;
          bank.pmSoundFx.forEach((fx, soundId) => {
            fx.reset();
            const player = bank.soundPlayers[soundId];
            if (player) player.setPlaybackRate(player.pmBaseRate === undefined ? player.playbackRate : player.pmBaseRate);
          });
        }
      };
      runtime.on("PROJECT_START", resetAll);
      runtime.on("PROJECT_STOP_ALL", resetAll);
    }

    getInfo() {
      return {
        id: "lmsSoundExpanded",
        color1: "#CF63CF",
        color2: "#C94FC9",
        color3: "#BD42BD",
        name: Scratch.translate("Sound Expanded"),
        blocks: [
          {
            opcode: "startLooping",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("start looping [SOUND]"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "startLoopingBeginEnd",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "start looping [SOUND] loop region [START] to [END] seconds"
            ),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              START: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "2",
              },
              END: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "4",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "stopLooping",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("stop looping [SOUND]"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
            },
            extensions: ["colours_sounds"],
          },

          "---",

          {
            opcode: "playSoundToAndWait",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "play sound [SOUND] from [START] to [END] seconds and wait"
            ),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              START: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "2",
              },
              END: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "4",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "playSoundTo",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "start sound [SOUND] from [START] to [END] seconds"
            ),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              START: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "2",
              },
              END: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: "4",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "pauseSound",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("[MODE] sound [SOUND]"),
            arguments: {
              MODE: {
                type: Scratch.ArgumentType.STRING,
                menu: "pauseMode",
              },
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "stopAllSpriteSounds",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("stop all sounds in [TARGET]"),
            arguments: {
              TARGET: {
                type: Scratch.ArgumentType.STRING,
                menu: "preciseTargets",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "pauseSounds",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("pause all sounds"),
            extensions: ["colours_sounds"],
          },
          {
            opcode: "resumeSounds",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("resume all sounds"),
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setSoundMode",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("set [MODE] of sound [SOUND] to [ON_OFF]"),
            arguments: {
              MODE: {
                type: Scratch.ArgumentType.STRING,
                menu: "soundMode",
              },
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              ON_OFF: {
                type: Scratch.ArgumentType.STRING,
                menu: "onOff",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "whenSound",
            blockType: Scratch.BlockType.HAT,
            isEdgeActivated: false,
            text: Scratch.translate("when sound [SOUND] [CONTROL]"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              CONTROL: {
                type: Scratch.ArgumentType.STRING,
                menu: "startsStops",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "soundIs",
            blockType: Scratch.BlockType.BOOLEAN,
            text: Scratch.translate("sound [SOUND] is [STATE]?"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              STATE: {
                type: Scratch.ArgumentType.STRING,
                menu: "soundState",
              },
            },
            extensions: ["colours_sounds"],
          },

          "---",

          {
            opcode: "attributeOfSound",
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate("[ATTRIBUTE] of [SOUND]"),
            arguments: {
              ATTRIBUTE: {
                type: Scratch.ArgumentType.STRING,
                menu: "attribute",
              },
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "soundAtTime",
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate(
              "[TYPE] of sound [SOUND] at [TIME] seconds in channel [CHANNEL]"
            ),
            arguments: {
              TYPE: {
                type: Scratch.ArgumentType.STRING,
                menu: "atTime",
              },
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              TIME: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 0,
              },
              CHANNEL: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 1,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "getSoundEffect",
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate("effect [EFFECT] of [TARGET]"),
            arguments: {
              EFFECT: {
                type: Scratch.ArgumentType.STRING,
                menu: "effect",
              },
              TARGET: {
                type: Scratch.ArgumentType.STRING,
                menu: "targets",
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "cropSound",
            blockShape: Scratch.BlockShape.SQUARE, // Desktop fork (section 321): type shapes, a data URL or empty
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate("crop sound [SOUND] from [START] to [END] seconds"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              START: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 0,
              },
              END: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 1,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "joinSound",
            blockShape: Scratch.BlockShape.SQUARE, // Desktop fork (section 321): type shapes, a data URL or empty
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate("join sound [SOUND] and [SOUND2]"),
            arguments: {
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              SOUND2: {
                type: Scratch.ArgumentType.SOUND,
              },
            },
            extensions: ["colours_sounds"],
          },

          "---",

          {
            opcode: "setSoundValue",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("set [TYPE] of sound [SOUND] to [VALUE]"),
            arguments: {
              TYPE: {
                type: Scratch.ArgumentType.STRING,
                menu: "soundValue",
              },
              SOUND: {
                type: Scratch.ArgumentType.SOUND,
              },
              VALUE: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 100,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setReverb",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set reverb of sound [SOUND] to time [TIME] decay [DECAY] mix [MIX]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              TIME: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 },
              DECAY: { type: Scratch.ArgumentType.NUMBER, defaultValue: 5 },
              MIX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setDelay",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set delay of sound [SOUND] to time [TIME] feedback [FEED] mix [MIX]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              TIME: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              FEED: { type: Scratch.ArgumentType.NUMBER, defaultValue: 60 },
              MIX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setPan3D",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set pan 3D of sound [SOUND] to x: [X] y: [Y] z: [Z]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              X: { type: Scratch.ArgumentType.NUMBER, defaultValue: 0 },
              Y: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              Z: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setTremolo",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set tremolo of sound [SOUND] to speed [SPEED] depth [DEPTH] mix [MIX]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              SPEED: { type: Scratch.ArgumentType.NUMBER, defaultValue: 35 },
              DEPTH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 80 },
              MIX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 100 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setFuzz",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set fuzz of sound [SOUND] to low [LOW] med-low [MED1] med-high [MED2] high [HIGH] mix [MIX]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              LOW: { type: Scratch.ArgumentType.NUMBER, defaultValue: 60 },
              MED1: { type: Scratch.ArgumentType.NUMBER, defaultValue: 80 },
              MED2: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              HIGH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 60 },
              MIX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setBitcrush",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set bitcrush of sound [SOUND] bits [BITS] freq [FREQ]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              BITS: { type: Scratch.ArgumentType.NUMBER, defaultValue: 65 },
              FREQ: { type: Scratch.ArgumentType.NUMBER, defaultValue: 60000 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setPass",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set [TYPE] of sound [SOUND] to frequency [FREQ] peak [PEAK]"
            ),
            arguments: {
              TYPE: { type: Scratch.ArgumentType.STRING, menu: "typePass" },
              SOUND: { type: Scratch.ArgumentType.SOUND },
              FREQ: { type: Scratch.ArgumentType.NUMBER, defaultValue: 400 },
              PEAK: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setFlanger",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set flanger of sound [SOUND] to time [TIME] speed [SPEED] depth [DEPTH] feed [FEED] mix [MIX]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              TIME: { type: Scratch.ArgumentType.NUMBER, defaultValue: 45 },
              SPEED: { type: Scratch.ArgumentType.NUMBER, defaultValue: 20 },
              DEPTH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 },
              FEED: { type: Scratch.ArgumentType.NUMBER, defaultValue: 10 },
              MIX: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setCompress",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set compressor of sound [SOUND] to threshold [THRESH] knee [KNEE] attack [ATTACK] release [RELEASE] ratio [RATIO]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              THRESH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 15 },
              KNEE: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              ATTACK: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              RELEASE: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
              RATIO: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "setEqualize",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate(
              "set equalizer of sound [SOUND] to gain low [LOW] mid [MID] high [HIGH] cutoff low [CUT_LOW] cutoff high [CUT_HIGH]"
            ),
            arguments: {
              SOUND: { type: Scratch.ArgumentType.SOUND },
              LOW: { type: Scratch.ArgumentType.NUMBER, defaultValue: 100 },
              MID: { type: Scratch.ArgumentType.NUMBER, defaultValue: 100 },
              HIGH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 100 },
              CUT_LOW: { type: Scratch.ArgumentType.NUMBER, defaultValue: -50 },
              CUT_HIGH: { type: Scratch.ArgumentType.NUMBER, defaultValue: 50 },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "resetEffect",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("reset [EFFECT] of sound [SOUND]"),
            arguments: {
              EFFECT: { type: Scratch.ArgumentType.STRING, menu: "effectMenu" },
              SOUND: { type: Scratch.ArgumentType.SOUND },
            },
            extensions: ["colours_sounds"],
          },

          "---",

          {
            opcode: "setProjectVolume",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("set project volume to [VALUE]%"),
            arguments: {
              VALUE: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: 100,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "changeProjectVolume",
            blockType: Scratch.BlockType.COMMAND,
            text: Scratch.translate("change project volume by [VALUE]"),
            arguments: {
              VALUE: {
                type: Scratch.ArgumentType.NUMBER,
                defaultValue: -10,
              },
            },
            extensions: ["colours_sounds"],
          },
          {
            opcode: "getProjectVolume",
            blockType: Scratch.BlockType.REPORTER,
            text: Scratch.translate("project volume"),
            extensions: ["colours_sounds"],
          },
        ],
        menus: {
          attribute: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("current time"), value: "current time" },
              { text: Scratch.translate("channels"), value: "channels" },
              { text: Scratch.translate("sample rate"), value: "sample rate" },
              { text: Scratch.translate("estimated bpm"), value: "estimated bpm" },
              { text: Scratch.translate("frequency data"), value: "frequency data" },
              { text: Scratch.translate("dataURI"), value: "dataURI" },
              { text: Scratch.translate("volume"), value: "volume" },
              { text: Scratch.translate("pitch"), value: "pitch" },
              { text: Scratch.translate("pan"), value: "pan" },
            ],
          },
          effect: {
            acceptReporters: false,
            items: [
              {
                text: Scratch.translate("pitch"),
                value: "pitch",
              },
              {
                text: Scratch.translate("pan"),
                value: "pan",
              },
            ],
          },
          targets: {
            acceptReporters: true,
            items: "_getTargets",
          },
          preciseTargets: {
            acceptReporters: true,
            items: "_getPreciseTargets",
          },
          pauseMode: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("pause"), value: "pause" },
              { text: Scratch.translate("resume"), value: "resume" },
            ],
          },
          soundMode: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("overlapping"), value: "overlap" },
              { text: Scratch.translate("reverse"), value: "reverse" },
            ],
          },
          onOff: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("on"), value: "on" },
              { text: Scratch.translate("off"), value: "off" },
            ],
          },
          startsStops: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("starts"), value: "starts" },
              { text: Scratch.translate("stops"), value: "stops" },
            ],
          },
          soundState: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("looping"), value: "looping" },
              { text: Scratch.translate("paused"), value: "paused" },
              { text: Scratch.translate("reversed"), value: "reversed" },
              { text: Scratch.translate("overlapping"), value: "overlapping" },
            ],
          },
          atTime: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("volume heard"), value: "loudness" },
              { text: Scratch.translate("raw noise"), value: "raw noise" },
              { text: Scratch.translate("tone"), value: "tone" },
            ],
          },
          soundValue: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("volume"), value: "volume" },
              { text: Scratch.translate("pitch"), value: "pitch" },
              { text: Scratch.translate("pan"), value: "pan" },
              { text: Scratch.translate("distortion"), value: "distortion" },
              { text: Scratch.translate("attack"), value: "attack" },
            ],
          },
          typePass: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("highpass"), value: "highpass" },
              { text: Scratch.translate("lowpass"), value: "lowpass" },
            ],
          },
          effectMenu: {
            acceptReporters: false,
            items: [
              { text: Scratch.translate("all effects"), value: "all effects" },
              { text: Scratch.translate("volume"), value: "volume" },
              { text: Scratch.translate("pitch"), value: "pitch" },
              { text: Scratch.translate("pan"), value: "pan" },
              { text: Scratch.translate("distortion"), value: "distortion" },
              { text: Scratch.translate("attack"), value: "attack" },
              { text: Scratch.translate("reverb"), value: "reverb" },
              { text: Scratch.translate("delay"), value: "delay" },
              { text: Scratch.translate("pan 3D"), value: "pan3D" },
              { text: Scratch.translate("tremolo"), value: "tremolo" },
              { text: Scratch.translate("fuzz"), value: "fuzz" },
              { text: Scratch.translate("bitcrush"), value: "bitcrush" },
              { text: Scratch.translate("highpass"), value: "highpass" },
              { text: Scratch.translate("lowpass"), value: "lowpass" },
              { text: Scratch.translate("flanger"), value: "flanger" },
              { text: Scratch.translate("compressor"), value: "compressor" },
              { text: Scratch.translate("equalizer"), value: "equalizer" },
            ],
          },
        },
      };
    }

    /* Sounds and their settings */

    // the sprite's sound a block names, with its player; null when there is none
    _sound(name, util) {
      const index = pmSoundBlocks.getSoundIndex(name, util);
      if (index < 0) return null;
      const sprite = util.target.sprite;
      const bank = sprite && sprite.soundBank;
      if (!bank) return null;
      const sound = sprite.sounds[index];
      const player = bank.soundPlayers[sound.soundId];
      if (!player) return null;
      return { sprite, sound, soundId: sound.soundId, bank, player };
    }

    // the sound's settings, made when a block first changes them
    _fx(found, create) {
      const { bank, soundId, player } = found;
      if (!bank.pmSoundFx) bank.pmSoundFx = new Map();
      let fx = bank.pmSoundFx.get(soundId);
      if (!fx && create) {
        patchPlayers(Object.getPrototypeOf(player));
        fx = new SoundFx(player.audioEngine.audioContext);
        bank.pmSoundFx.set(soundId, fx);
      }
      if (fx && player.pmFx !== fx) {
        player.pmFx = fx;
        // a sound already playing goes through its settings at once
        if (player.isPlaying && player.outputNode) routeThrough(player.outputNode, fx, playerDestination(player));
      }
      return fx || null;
    }

    _followBank(bank) {
      if (!bank || this._followed.has(bank)) return;
      this._followed.add(bank);
      const follow = (player) => {
        if (!player || player.pmSoundEvents) return;
        player.pmSoundEvents = true;
        patchPlayers(Object.getPrototypeOf(player));
        if (bank.pmSoundFx && bank.pmSoundFx.has(player.id)) player.pmFx = bank.pmSoundFx.get(player.id);
        player.on("play", () => this._soundEvent(bank, player, "starts"));
        player.on("stop", () => this._soundEvent(bank, player, "stops"));
      };
      for (const soundId in bank.soundPlayers) follow(bank.soundPlayers[soundId]);
      const { addSoundPlayer } = bank;
      bank.addSoundPlayer = function (player) {
        follow(player);
        return addSoundPlayer.call(this, player);
      };
    }

    // "when sound starts / stops" of the target that plays it (a script queued, never restarted: plain calls stay plain)
    _soundEvent(bank, player, type) {
      runtime.allScriptsByOpcodeDo("lmsSoundExpanded_whenSound", (script, target) => {
        if (!target.sprite || target.sprite.soundBank !== bank) return;
        const playing = bank.playerTargets.get(player.id);
        if (playing && playing !== target) return;
        const sound = target.sprite.sounds.find((item) => item.soundId === player.id);
        if (!sound) return;
        const thread = runtime._pushThread(script.blockId, target);
        thread[SOUND_EVENT] = { name: sound.name, type };
      });
    }

    /* Looping (Sound Expanded) */

    _startLooping(util, sound, loopStart, loopEnd) {
      const index = this._getSoundIndex(sound, util);
      if (index < 0) return;

      const target = util.target;
      const sprite = util.target.sprite;

      const soundId = sprite.sounds[index].soundId;
      const soundPlayer = sprite.soundBank.soundPlayers[soundId];

      if (!soundPlayer.isPlaying) {
        soundCategory._addWaitingSound(target.id, soundId);
        sprite.soundBank.playSound(util.target, soundId);
      }

      if (!soundPlayer.outputNode) return;

      soundPlayer.outputNode.loop = true;
      soundPlayer.outputNode.loopStart = loopStart;
      // If loopEnd is the default of 0, then loopStart is ignored
      soundPlayer.outputNode.loopEnd =
        loopEnd || soundPlayer.outputNode.buffer.duration;
    }

    startLooping(args, util) {
      this._startLooping(util, args.SOUND, 0, 0);
    }

    startLoopingBeginEnd(args, util) {
      this._startLooping(
        util,
        args.SOUND,
        Scratch.Cast.toNumber(args.START),
        Scratch.Cast.toNumber(args.END)
      );
    }

    stopLooping(args, util) {
      const index = this._getSoundIndex(args.SOUND, util);
      if (index < 0) return false;
      const sprite = util.target.sprite;

      const soundId = sprite.sounds[index].soundId;
      const soundPlayer = sprite.soundBank.soundPlayers[soundId];

      if (!soundPlayer.outputNode) return;
      soundPlayer.outputNode.loop = false;
    }

    /* Playing */

    // https://github.com/scratchfoundation/scratch-vm/blob/7c1187cc1fe1c763ef61598875acd4fc9a0c8c2e/src/blocks/scratch3_sound.js#L164
    _playSoundAt(args, util, storeWaiting) {
      const index = this._getSoundIndex(args.SOUND, util);
      if (index >= 0) {
        const { target } = util;
        const { sprite } = target;
        const { soundId } = sprite.sounds[index];
        const start = Math.max(Scratch.Cast.toNumber(args.START), 0);
        const end =
          args.END == undefined ? undefined : Scratch.Cast.toNumber(args.END);
        if (sprite.soundBank) {
          if (storeWaiting === true) {
            // @ts-expect-error not typed
            Scratch.vm.runtime.ext_scratch3_sound._addWaitingSound(
              target.id,
              soundId
            );
          } else {
            // @ts-expect-error not typed
            Scratch.vm.runtime.ext_scratch3_sound._removeWaitingSound(
              target.id,
              soundId
            );
          }
          return this._playSoundBankSound(
            sprite.soundBank,
            target,
            soundId,
            start,
            end
          );
        }
      }
    }

    // https://github.com/scratchfoundation/scratch-audio/blob/6fb4b142a5f3198483e4c4f992fb623d5e9d1ed5/src/SoundBank.js#L89
    _playSoundBankSound(bank, target, soundId, start, end) {
      const effects = bank.getSoundEffects(soundId);
      const player = bank.getSoundPlayer(soundId);

      if (bank.playerTargets.get(soundId) !== target) {
        // make sure to stop the old sound, effectively "forking" the output
        // when the target switches before we adjust it's effects
        player.stop();
      }

      bank.playerTargets.set(soundId, target);
      effects.addSoundPlayer(player);
      effects.setEffectsFromTarget(target);
      player.connect(effects);

      this._playSoundPlayer(player, start, end);

      return player.finished();
    }

    // https://github.com/scratchfoundation/scratch-audio/blob/6fb4b142a5f3198483e4c4f992fb623d5e9d1ed5/src/SoundPlayer.js#L253
    _playSoundPlayer(player, start, end) {
      if (player.isStarting) {
        player.emit("stop");
        player.emit("play");
        return;
      }

      beforePlay(player); // Desktop fork (section 372): the sound's own settings, as a play by the engine
      if (player.isPlaying) {
        player.stop();
      }

      if (player.initialized) {
        player._createSource();
      } else {
        player.initialize();
      }

      if (end === undefined) {
        player.outputNode.start(0, start);
      } else {
        player.outputNode.start(0, start, Math.max(end - start, 0));
      }

      player.isPlaying = true;

      const { currentTime, DECAY_DURATION } = player.audioEngine;
      player.startingUntil = currentTime + DECAY_DURATION;

      player.emit("play");
      afterPlay(player);
    }

    playSoundTo(args, util) {
      this._playSoundAt(args, util);
    }

    playSoundToAndWait(args, util) {
      return this._playSoundAt(args, util, true);
    }

    pauseSound(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return;
      const { bank, soundId, player } = found;
      if (Cast.toString(args.MODE) === "pause") {
        if (!player.isPlaying) return;
        const fx = this._fx(found, true);
        const source = player.outputNode;
        fx.pausedLoop = source && source.loop ? [source.loopStart, source.loopEnd] : null;
        fx.pausedAt = playerPosition(player);
        player.stop();
        fx.paused = true;
        return;
      }
      const fx = this._fx(found, false);
      if (!fx || !fx.paused) return;
      const loop = fx.pausedLoop;
      const at = fx.pausedAt;
      const target = bank.playerTargets.get(soundId) || util.target;
      bank.playSound(target, soundId, at);
      fx.pausedLoop = null;
      if (loop && player.outputNode) {
        player.outputNode.loop = true;
        player.outputNode.loopStart = loop[0];
        player.outputNode.loopEnd = loop[1];
      }
    }

    stopAllSpriteSounds(args, util) {
      const targets = [];
      switch (args.TARGET) {
        case "_myself_":
          targets.push(util.target);
          break;
        case "_stage_":
          targets.push(runtime.getTargetForStage());
          break;
        case "_myfamily_":
          targets.push(...util.target.sprite.clones);
          break;
        default:
          targets.push(runtime.getSpriteTargetByName(args.TARGET));
      }

      for (const target of targets) {
        if (!target) continue;

        const sprite = target.sprite;
        const soundBank = sprite.soundBank;

        const allSounds = Object.values(soundBank.soundPlayers);
        for (const sound of allSounds) {
          if (sound.isPlaying) {
            soundBank.stop(target, sound.id);
          }
        }
      }
    }

    pauseSounds(args, util) {
      this._toggleSoundState(args, util, true);
    }

    resumeSounds(args, util) {
      this._toggleSoundState(args, util, false);
    }

    _toggleSoundState(args, util, state) {
      const sprite = util.target.sprite;
      const audioContext = sprite.soundBank.audioEngine.audioContext;

      if (state) {
        audioContext.suspend();
        return;
      } else {
        audioContext.resume();
        return;
      }
    }

    setSoundMode(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return;
      const on = Cast.toString(args.ON_OFF) === "on";
      const mode = Cast.toString(args.MODE);
      if (mode === "overlap") {
        const fx = this._fx(found, on);
        if (fx) fx.overlap = on;
      } else if (mode === "reverse") {
        const fx = this._fx(found, on);
        if (!fx || fx.reversed === on) return;
        fx.reversed = on;
        // a playing sound stops: it plays the other way from its next start
        if (found.player.isPlaying) found.bank.stop(found.bank.playerTargets.get(found.soundId), found.soundId);
      }
    }

    whenSound(args, util) {
      const data = util.thread[SOUND_EVENT];
      if (!data || data.type !== args.CONTROL) return false;
      const index = this._getSoundIndex(args.SOUND, util);
      return index >= 0 && util.target.sprite.sounds[index].name === data.name;
    }

    soundIs(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return false;
      const fx = this._fx(found, false);
      switch (Cast.toString(args.STATE)) {
        case "looping":
          return !!(found.player.outputNode && found.player.outputNode.loop);
        case "paused":
          return !!(fx && fx.paused);
        case "reversed":
          return !!(fx && fx.reversed);
        case "overlapping":
          return !!(fx && fx.overlap);
      }
      return false;
    }

    /* Information */

    // the sound as it plays: reversed when its setting says so
    _buffer(found) {
      const fx = this._fx(found, false);
      const buffer = found.player.buffer;
      if (!buffer) return null;
      return fx && fx.reversed ? reversedBuffer(buffer, found.player.audioEngine.audioContext) : buffer;
    }

    attributeOfSound(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return 0;
      const { sound, player } = found;
      const soundBuffer = player.buffer;
      const fx = this._fx(found, false);

      switch (args.ATTRIBUTE) {
        case "current time":
          return Math.round(playerPosition(player) * 1000) / 1000;
        case "channels":
          return soundBuffer ? soundBuffer.numberOfChannels : 0;
        case "sample rate":
          return soundBuffer ? soundBuffer.sampleRate : 0;
        case "estimated bpm":
          return soundBuffer ? this._bpm(soundBuffer) : 0;
        case "frequency data":
          return JSON.stringify(Array.from(this._fx(found, true).frequencyData()));
        case "dataURI":
          return sound.asset.encodeDataURI();
        case "volume":
          return fx ? Math.round(fx.volume * 10000) / 100 : 100;
        case "pitch":
          return fx ? Math.round((fx.rate - 1) * 100) : 0;
        case "pan": {
          const pan = fx && fx.effects.PAN;
          return pan ? Math.round(pan.values.pan * 100) : 0;
        }
      }
      return 0;
    }

    // beats per minute guessed from the loudest peaks, once per decoded sound
    _bpm(buffer) {
      if (!this._bpms) this._bpms = new WeakMap();
      if (this._bpms.has(buffer)) return this._bpms.get(buffer);
      const data = buffer.getChannelData(0);
      const sampleRate = buffer.sampleRate;
      const peaks = [];
      let lastPeakIndex = 0;
      let max = 0.1;
      for (let i = 0; i < data.length; i++) {
        if (data[i] > max) max = data[i];
      }
      for (let i = 0; i < data.length; i++) {
        if (data[i] > max - 0.1 && i - lastPeakIndex > sampleRate / 4) {
          peaks.push(i);
          lastPeakIndex = i;
        }
      }
      let total = 0;
      for (let i = 1; i < peaks.length; i++) total += peaks[i] - peaks[i - 1];
      const value = Math.round((sampleRate / (total / (peaks.length - 1))) * 60);
      const bpm = isFinite(value) ? value : 0;
      this._bpms.set(buffer, bpm);
      return bpm;
    }

    soundAtTime(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return 0;
      const buffer = this._buffer(found);
      if (!buffer) return 0;
      const time = Cast.toNumber(args.TIME);
      const channel = Math.floor(Cast.toNumber(args.CHANNEL)) - 1;
      if (time < 0 || time > buffer.duration || channel < 0 || channel > buffer.numberOfChannels - 1) return 0;
      const type = Cast.toString(args.TYPE);
      const sampleRate = buffer.sampleRate;
      const channelData = buffer.getChannelData(channel);
      const sampleIndex = Math.min(channelData.length - 1, Math.floor(sampleRate * time));
      const fx = this._fx(found, false);
      const volume = fx ? fx.volume : 1;
      if (type === "raw noise") return channelData[sampleIndex] * volume;
      if (type !== "loudness" && type !== "tone") return "";

      if (!this._atTimeCache) this._atTimeCache = new WeakMap();
      let cache = this._atTimeCache.get(buffer);
      if (!cache) {
        cache = new Map();
        this._atTimeCache.set(buffer, cache);
      }
      const key = `${type}|${time}|${channel}`;
      if (cache.has(key)) return cache.get(key) * (type === "loudness" ? volume : 1);

      const windowSize = sampleRate * 0.1;
      const startSample = Math.max(0, Math.floor(sampleIndex - windowSize / 2));
      const endSample = Math.min(channelData.length, Math.floor(sampleIndex + windowSize / 2));
      let value = 0;
      if (type === "loudness") {
        for (let i = startSample; i < endSample; i++) value += channelData[i] * channelData[i];
        const rms = Math.sqrt(value / Math.max(1, endSample - startSample));
        const dB = 20 * Math.log10(rms);
        value = clamp((dB + 50) / 50, 0, 1) * 100;
        if (isNaN(value)) value = 0;
        cache.set(key, value);
        return value * volume;
      }
      // tone: the strongest repeating period of the window (a pitch guess in hertz)
      const data = channelData.subarray(startSample, endSample);
      const size = data.length;
      const tauArray = new Float64Array(size);
      for (let tau = 1; tau < size; tau++) {
        let sum = 0;
        for (let i = 0; i < size - tau; i++) {
          const diff = data[i] - data[i + tau];
          sum += diff * diff;
        }
        tauArray[tau] = sum;
      }
      let running = 0;
      for (let tau = 1; tau < size; tau++) {
        running += tauArray[tau];
        tauArray[tau] *= tau / running;
      }
      let bestTau = -1;
      for (let tau = 1; tau < size; tau++) {
        if (tauArray[tau] < 0.1) {
          bestTau = tau;
          break;
        }
      }
      value = bestTau > 0 ? sampleRate / bestTau : 0;
      cache.set(key, value);
      return value;
    }

    getSoundEffect(args, util) {
      return pmSharedBlocks.lmsSoundExpanded_getSoundEffect(args, util);
    }

    _wavDataURL(buffer) {
      const numberOfChannels = buffer.numberOfChannels;
      const numFrames = buffer.length;
      const numSamples = numFrames * numberOfChannels;
      const view = new DataView(new ArrayBuffer(44 + numSamples * 2));
      let offset = 0;
      const write = (is32Bit, littleEndian, data) => {
        if (is32Bit) {
          view.setUint32(offset, data, littleEndian);
          offset += 4;
        } else {
          view.setUint16(offset, data, littleEndian);
          offset += 2;
        }
      };
      write(true, false, 0x52494646); // "RIFF"
      write(true, true, 36 + numSamples * 2);
      write(true, false, 0x57415645); // "WAVE"
      write(true, false, 0x666d7420); // "fmt "
      write(true, true, 16);
      write(false, true, 1); // PCM
      write(false, true, numberOfChannels);
      write(true, true, buffer.sampleRate);
      write(true, true, buffer.sampleRate * numberOfChannels * 2);
      write(false, true, numberOfChannels * 2);
      write(false, true, 16);
      write(true, false, 0x64617461); // "data"
      write(true, true, numSamples * 2);
      const channels = [];
      for (let c = 0; c < numberOfChannels; c++) channels.push(buffer.getChannelData(c));
      for (let i = 0; i < numFrames; i++) {
        for (let c = 0; c < numberOfChannels; c++) {
          const sample = clamp(channels[c][i], -1, 1);
          view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
          offset += 2;
        }
      }
      return pmImage.blobToDataURL(new Blob([view], { type: "audio/wav" })).catch(() => "");
    }

    cropSound(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return "";
      const buffer = this._buffer(found);
      const start = Math.max(0, Cast.toNumber(args.START));
      const end = Math.min(buffer ? buffer.duration : 0, Cast.toNumber(args.END));
      if (!buffer || !(start < end)) return "";
      const startSample = Math.floor(start * buffer.sampleRate);
      const endSample = Math.floor(end * buffer.sampleRate);
      if (endSample <= startSample) return "";
      const ctx = found.player.audioEngine.audioContext;
      const cropped = ctx.createBuffer(buffer.numberOfChannels, endSample - startSample, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        cropped.getChannelData(c).set(buffer.getChannelData(c).subarray(startSample, endSample));
      }
      return this._wavDataURL(cropped);
    }

    joinSound(args, util) {
      const first = this._sound(args.SOUND, util);
      const second = this._sound(args.SOUND2, util);
      if (!first || !second) return "";
      const buffer1 = this._buffer(first);
      const buffer2 = this._buffer(second);
      if (!buffer1 || !buffer2) return "";
      // decoded sounds of a project all have the audio engine's sample rate; mono and stereo join as stereo
      const channels = Math.max(buffer1.numberOfChannels, buffer2.numberOfChannels);
      if (buffer1.sampleRate !== buffer2.sampleRate) return "";
      const ctx = first.player.audioEngine.audioContext;
      const joined = ctx.createBuffer(channels, buffer1.length + buffer2.length, buffer1.sampleRate);
      for (let c = 0; c < channels; c++) {
        const data = joined.getChannelData(c);
        data.set(buffer1.getChannelData(Math.min(c, buffer1.numberOfChannels - 1)), 0);
        data.set(buffer2.getChannelData(Math.min(c, buffer2.numberOfChannels - 1)), buffer1.length);
      }
      return this._wavDataURL(joined);
    }

    /* Effects of one sound (from Tune Shark V3, same inputs) */

    _effect(args, util, type, values) {
      const found = this._sound(args.SOUND, util);
      if (!found) return;
      this._fx(found, true).setEffect(type, values);
    }

    setSoundValue(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return;
      const fx = this._fx(found, true);
      const value = Cast.toNumber(args.VALUE) / 100;
      switch (Cast.toString(args.TYPE)) {
        case "volume":
          fx.volume = clamp(value, 0, 1);
          fx.input.gain.value = fx.volume;
          break;
        case "pitch": {
          fx.rate = Math.max(0, value + 1);
          const player = found.player;
          player.setPlaybackRate(player.pmBaseRate === undefined ? player.playbackRate : player.pmBaseRate);
          break;
        }
        case "pan":
          fx.setEffect("PAN", { pan: clamp(value, -1, 1) });
          break;
        case "distortion":
          fx.setEffect("DISTORTION", { gain: value });
          break;
        case "attack":
          fx.attack = Math.max(0, value);
          break;
      }
    }

    setReverb(args, util) {
      this._effect(args, util, "REVERB", {
        time: Cast.toNumber(args.TIME) / 10,
        decay: Cast.toNumber(args.DECAY) / 10,
        mix: Cast.toNumber(args.MIX) / 100,
      });
    }

    setDelay(args, util) {
      this._effect(args, util, "DELAY", {
        time: clamp(Cast.toNumber(args.TIME) / 100, 0, 1),
        feedback: Cast.toNumber(args.FEED) / 100,
        mix: Cast.toNumber(args.MIX) / 100,
      });
    }

    setPan3D(args, util) {
      this._effect(args, util, "PAN3D", {
        x: Cast.toNumber(args.X),
        y: Cast.toNumber(args.Y),
        z: Cast.toNumber(args.Z) - 1,
      });
    }

    setTremolo(args, util) {
      this._effect(args, util, "TREMOLO", {
        speed: Cast.toNumber(args.SPEED) / 5,
        depth: clamp(Cast.toNumber(args.DEPTH) / 100, 0, 1),
        mix: Cast.toNumber(args.MIX) / 100,
      });
    }

    setFuzz(args, util) {
      this._effect(args, util, "FUZZ", {
        lowGain: clamp(Cast.toNumber(args.LOW) / 100, 0, 1),
        midLowGain: clamp(Cast.toNumber(args.MED1) / 100, 0, 1),
        midHighGain: clamp(Cast.toNumber(args.MED2) / 100, 0, 1),
        highGain: clamp(Cast.toNumber(args.HIGH) / 100, 0, 1),
        mix: Cast.toNumber(args.MIX) / 100,
      });
    }

    setBitcrush(args, util) {
      this._effect(args, util, "BITCRUSH", {
        bits: Math.max(10, Cast.toNumber(args.BITS)) / 10,
        frequency: Math.max(30000, Cast.toNumber(args.FREQ)),
      });
    }

    setPass(args, util) {
      this._effect(args, util, Cast.toString(args.TYPE) === "highpass" ? "HIGHPASS" : "LOWPASS", {
        frequency: Cast.toNumber(args.FREQ),
        peak: Cast.toNumber(args.PEAK) / 5,
      });
    }

    setFlanger(args, util) {
      this._effect(args, util, "FLANGER", {
        time: Cast.toNumber(args.TIME) / 100,
        speed: Cast.toNumber(args.SPEED) / 100,
        depth: Cast.toNumber(args.DEPTH) / 100,
        feedback: Cast.toNumber(args.FEED) / 100,
        mix: Cast.toNumber(args.MIX) / 100,
      });
    }

    setCompress(args, util) {
      this._effect(args, util, "COMPRESSOR", {
        threshold: clamp(Cast.toNumber(args.THRESH) * -1, -100, 0),
        ratio: Cast.toNumber(args.RATIO) / 5,
        attack: clamp(Cast.toNumber(args.ATTACK) / 100, 0, 1),
        release: clamp(Cast.toNumber(args.RELEASE) / 100, 0, 1),
        knee: Cast.toNumber(args.KNEE) / 2.5,
      });
    }

    setEqualize(args, util) {
      this._effect(args, util, "EQUALIZER", {
        cutoffHigh: 120 * (Cast.toNumber(args.CUT_HIGH) + 100),
        cutoffLow: 120 * (Cast.toNumber(args.CUT_LOW) + 100),
        low: Cast.toNumber(args.LOW) / 10,
        mid: Cast.toNumber(args.MID) / 10,
        high: Cast.toNumber(args.HIGH) / 10,
      });
    }

    resetEffect(args, util) {
      const found = this._sound(args.SOUND, util);
      if (!found) return;
      const fx = this._fx(found, false);
      if (!fx) return;
      const player = found.player;
      const effect = Cast.toString(args.EFFECT);
      switch (effect) {
        case "all effects":
          for (const type in fx.effects) fx.removeEffect(type);
          fx.volume = 1;
          fx.input.gain.value = 1;
          fx.rate = 1;
          fx.attack = 0;
          break;
        case "volume":
          fx.volume = 1;
          fx.input.gain.value = 1;
          return;
        case "pitch":
          fx.rate = 1;
          break;
        case "attack":
          fx.attack = 0;
          return;
        default:
          fx.removeEffect(effect.toUpperCase());
          return;
      }
      player.setPlaybackRate(player.pmBaseRate === undefined ? player.playbackRate : player.pmBaseRate);
    }

    /* Project volume (Sound Expanded) */

    setProjectVolume(args) {
      const value = Scratch.Cast.toNumber(args.VALUE) / 100;
      const newVolume = Scratch.Cast.toNumber(pmMathUtil.clamp(value, 0, 1));
      runtime.audioEngine.inputNode.gain.value = newVolume;
    }

    changeProjectVolume(args) {
      const value = Scratch.Cast.toNumber(args.VALUE) / 100;
      const volume = runtime.audioEngine.inputNode.gain.value;
      const newVolume = Scratch.Cast.toNumber(
        pmMathUtil.clamp(volume + value, 0, 1)
      );
      runtime.audioEngine.inputNode.gain.value = newVolume;
    }

    getProjectVolume(args, util) {
      return pmSharedBlocks.lmsSoundExpanded_getProjectVolume(args, util);
    }

    /* Utility Functions */

    _getSoundIndex(soundName, util) {
      return pmSoundBlocks.getSoundIndex(soundName, util);
    }

    _populateTargetMenu() {
      return Scratch.vm.runtime.getSpriteNames();
    }

    _getTargets() {
      let spriteNames = [
        { text: "myself", value: "_myself_" },
        { text: "Stage", value: "_stage_" },
      ];

      spriteNames = spriteNames.concat(this._populateTargetMenu());
      return spriteNames;
    }

    _getPreciseTargets() {
      let spriteNames = [
        { text: "myself", value: "_myself_" },
        { text: "myself and clones", value: "_myfamily_" },
        { text: "Stage", value: "_stage_" },
      ];

      spriteNames = spriteNames.concat(this._populateTargetMenu());
      return spriteNames;
    }
  }

  Scratch.extensions.register(new SoundExpanded());
})(Scratch);
});
