import React from 'react';
import {
  Camera,
  Flame,
  Gamepad2,
  MousePointerClick,
  Navigation,
  Pause,
  RotateCw,
} from 'lucide-react';
import { GameMode, HudTelemetry } from './types';

interface HUDProps {
  telemetry: HudTelemetry;
  gameMode: GameMode;
  onToggleCamera: () => void;
  onPause: () => void;
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export const HUD: React.FC<HUDProps> = ({
  telemetry,
  gameMode,
  onToggleCamera,
  onPause,
}) => {
  const {
    speedKmh,
    altitude,
    boost,
    isBoosting,
    maneuverCooldown,
    maneuverBonusActive,
    cameraMode,
    pitchRad,
    rollRad,
    yawDeg,
    score,
    combo,
    ringsPassed,
    totalRings,
    timeLeft,
    elapsedTime,
    ringIndicator,
    gamepadConnected,
    pointerLocked,
    collisionTick,
    lastPopup,
  } = telemetry;

  const isLowTime = gameMode === 'arcade' && timeLeft <= 10;
  const isFpv = cameraMode === 'fpv';
  const rollDeg = (-rollRad * 180) / Math.PI;
  const pitchOffsetPx = Math.max(-90, Math.min(90, pitchRad * 165));
  const altRatio = Math.min(1, Math.max(0, altitude / 135));
  const maneuverReady = maneuverCooldown >= 0.99;

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden select-none">
      {/* Subtle collision vignette flash */}
      {collisionTick > 0 && (
        <div
          key={collisionTick}
          className="collision-flash-anim pointer-events-none fixed inset-0 border-[6px] border-amber-500/80"
          style={{
            boxShadow: 'inset 0 0 90px rgba(239, 68, 68, 0.55)',
          }}
        />
      )}

      {/* ==================== TACTICAL FPV OVERLAY ==================== */}
      {isFpv && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          {/* Artificial Horizon & Central Crosshair */}
          <div className="relative h-72 w-96 overflow-hidden">
            {/* Pitch + Roll Moving Horizon */}
            <svg
              viewBox="-160 -120 320 240"
              className="h-full w-full"
              aria-hidden="true"
            >
              <g
                transform={`translate(0, ${pitchOffsetPx.toFixed(1)}) rotate(${rollDeg.toFixed(1)})`}
              >
                {/* Main horizon line */}
                <line
                  x1="-125"
                  y1="0"
                  x2="-30"
                  y2="0"
                  stroke="#a855f7"
                  strokeWidth="2"
                  strokeOpacity="0.9"
                />
                <line
                  x1="30"
                  y1="0"
                  x2="125"
                  y2="0"
                  stroke="#a855f7"
                  strokeWidth="2"
                  strokeOpacity="0.9"
                />
                {/* Horizon end ticks */}
                <line x1="-125" y1="0" x2="-125" y2="8" stroke="#a855f7" strokeWidth="2" />
                <line x1="125" y1="0" x2="125" y2="8" stroke="#a855f7" strokeWidth="2" />

                {/* Upper pitch rung (+15 deg) */}
                <line
                  x1="-52"
                  y1="-38"
                  x2="-18"
                  y2="-38"
                  stroke="#ffffff"
                  strokeWidth="1.5"
                  strokeOpacity="0.65"
                />
                <line
                  x1="18"
                  y1="-38"
                  x2="52"
                  y2="-38"
                  stroke="#ffffff"
                  strokeWidth="1.5"
                  strokeOpacity="0.65"
                />

                {/* Lower pitch rung (-15 deg) */}
                <line
                  x1="-52"
                  y1="38"
                  x2="-18"
                  y2="38"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                  strokeOpacity="0.75"
                />
                <line
                  x1="18"
                  y1="38"
                  x2="52"
                  y2="38"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                  strokeOpacity="0.75"
                />
              </g>

              {/* Fixed Center Bore-Sight Reticle */}
              <g stroke="#ffffff" strokeWidth="1.75" strokeOpacity="0.92" fill="none">
                <circle cx="0" cy="0" r="3" fill="#f59e0b" stroke="none" />
                <path d="M -22 0 L -8 0 L -4 6" />
                <path d="M 22 0 L 8 0 L 4 6" />
                <line x1="0" y1="-14" x2="0" y2="-7" />
              </g>
            </svg>

            {/* FPV Compass Heading readout */}
            <div className="absolute top-1 left-1/2 -translate-x-1/2 bg-black/65 px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-zinc-200 tabular-nums border border-white/15 rounded">
              HDG {String(yawDeg).padStart(3, '0')}°
            </div>
          </div>

          {/* Right-side Tactical Altitude Bar */}
          <div className="fixed right-6 top-1/2 -translate-y-1/2 flex items-center gap-2.5">
            <div className="bg-black/75 border border-white/15 rounded px-2 py-1 text-right">
              <div className="text-[10px] font-medium tracking-wider text-zinc-400">
                ALT
              </div>
              <div className="font-mono text-sm font-bold text-amber-400 tabular-nums">
                {altitude}m
              </div>
            </div>
            <div className="relative h-52 w-3 rounded bg-black/75 border border-white/15 overflow-hidden">
              <div
                className="absolute bottom-0 left-0 right-0 bg-purple-500 transition-transform duration-75"
                style={{
                  height: '100%',
                  transform: `translateY(${(1 - altRatio) * 100}%)`,
                }}
              />
              {/* Scale ticks */}
              <div className="absolute inset-0 flex flex-col justify-between py-2 px-0.5 pointer-events-none">
                <span className="block h-px w-full bg-white/35" />
                <span className="block h-px w-2/3 bg-white/25" />
                <span className="block h-px w-full bg-white/35" />
                <span className="block h-px w-2/3 bg-white/25" />
                <span className="block h-px w-full bg-white/35" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== OFF-SCREEN TARGET RING ARROW ==================== */}
      {ringIndicator.visible && (
        <div
          className="pointer-events-none fixed z-20 -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${ringIndicator.xPercent}%`,
            top: `${ringIndicator.yPercent}%`,
          }}
        >
          <div className="flex flex-col items-center gap-1">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full bg-black/80 border-2 ${
                ringIndicator.isSpecial || ringIndicator.isFinish
                  ? 'border-amber-400 text-amber-400'
                  : 'border-purple-400 text-purple-400'
              }`}
              style={{
                transform: `rotate(${ringIndicator.angleDeg + 90}deg)`,
              }}
            >
              <Navigation className="h-5 w-5 fill-current" />
            </div>
            <span className="bg-black/80 border border-white/15 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-100 tabular-nums">
              {ringIndicator.isFinish ? 'CHEGADA · ' : ''}
              {ringIndicator.distance}m
            </span>
          </div>
        </div>
      )}

      {/* ==================== TRANSIENT SCORE POPUP ==================== */}
      {lastPopup && (
        <div
          key={lastPopup.id}
          className="hud-popup-anim pointer-events-none fixed left-1/2 top-24 z-20 text-center"
        >
          <div
            className={`font-[var(--font-display)] text-2xl font-bold tracking-wide drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)] ${
              lastPopup.accent === 'amber'
                ? 'text-amber-400'
                : lastPopup.accent === 'cyan'
                  ? 'text-cyan-300'
                  : 'text-purple-300'
            }`}
          >
            {lastPopup.label}
          </div>
          {lastPopup.sublabel && (
            <div className="mt-0.5 bg-black/75 border border-white/15 rounded px-2.5 py-0.5 text-xs font-medium text-zinc-200">
              {lastPopup.sublabel}
            </div>
          )}
        </div>
      )}

      {/* ==================== TOP BAR PERIMETER HUD ==================== */}
      <div className="fixed top-4 left-4 right-4 flex items-start justify-between gap-4">
        {/* Top-Left: Score, Combo & Ring Progress */}
        <div className="bg-black/75 border border-white/15 rounded-lg px-4 py-2.5 min-w-[205px]">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <div className="text-[11px] font-medium text-zinc-400">
                Pontuação
              </div>
              <div className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-white tabular-nums leading-tight">
                {score.toLocaleString('pt-BR')}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-medium text-zinc-400">Combo</div>
              <div
                className={`font-[var(--font-display)] text-2xl font-bold tabular-nums leading-tight ${
                  combo >= 4
                    ? 'text-amber-400'
                    : combo >= 2
                      ? 'text-purple-400'
                      : 'text-zinc-300'
                }`}
              >
                x{combo}
              </div>
            </div>
          </div>

          <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between text-xs text-zinc-300">
            <span>
              {gameMode === 'arcade' ? 'Progresso' : 'Arcos atravessados'}
            </span>
            <span className="font-mono font-semibold text-white tabular-nums">
              {gameMode === 'arcade'
                ? `${Math.min(ringsPassed + 1, totalRings)} / ${totalRings}`
                : ringsPassed}
            </span>
          </div>
        </div>

        {/* Top-Center: Race Timer / Mode Info */}
        <div className="bg-black/75 border border-white/15 rounded-lg px-5 py-2.5 text-center min-w-[168px]">
          {gameMode === 'arcade' ? (
            <>
              <div className="text-[11px] font-medium text-zinc-400">
                Tempo Restante
              </div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums leading-tight ${
                  isLowTime ? 'text-amber-400' : 'text-white'
                }`}
              >
                {formatTime(timeLeft)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                Corrida {formatTime(elapsedTime)} · Alvo {ringIndicator.distance}m
              </div>
            </>
          ) : (
            <>
              <div className="text-[11px] font-medium text-purple-300">
                Voo Livre
              </div>
              <div className="font-mono text-xl font-bold text-white tabular-nums leading-tight">
                {formatTime(elapsedTime)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                Próximo arco · {ringIndicator.distance}m
              </div>
            </>
          )}
        </div>

        {/* Top-Right: Camera Toggle, Gamepad Status & Pause */}
        <div className="pointer-events-auto flex items-center gap-2">
          {gamepadConnected && (
            <div
              className="flex items-center gap-1.5 bg-black/75 border border-purple-500/40 rounded-lg px-3 py-2 text-xs font-medium text-purple-300 whitespace-nowrap"
              title="Controle conectado via Gamepad API"
            >
              <Gamepad2 className="h-4 w-4 text-purple-400 shrink-0" />
              <span className="hidden sm:inline">Controle</span>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleCamera}
            className="flex items-center gap-2 bg-black/75 hover:bg-black/90 border border-white/15 hover:border-purple-400/60 rounded-lg px-3.5 py-2 text-xs font-semibold text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Camera className="h-4 w-4 text-purple-400 shrink-0" />
            <span>{isFpv ? 'FPV' : '3ª Pessoa'}</span>
            <span className="font-mono text-[11px] text-zinc-400">[C]</span>
          </button>

          <button
            type="button"
            onClick={onPause}
            aria-label="Pausar jogo"
            className="flex items-center gap-1.5 bg-black/75 hover:bg-black/90 border border-white/15 hover:border-amber-400/60 rounded-lg px-3.5 py-2 text-xs font-semibold text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Pause className="h-4 w-4 text-amber-400 shrink-0" />
            <span className="hidden sm:inline">Pausa</span>
          </button>
        </div>
      </div>

      {/* ==================== BOTTOM PERIMETER HUD ==================== */}
      <div className="fixed bottom-4 left-4 right-4 flex items-end justify-between gap-4">
        {/* Bottom-Left: Speed & Altitude Telemetry */}
        <div className="bg-black/75 border border-white/15 rounded-lg px-4 py-2.5 flex items-center gap-5">
          <div>
            <div className="text-[11px] font-medium text-zinc-400">
              Velocidade
            </div>
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-2xl font-bold text-white tabular-nums leading-none">
                {speedKmh}
              </span>
              <span className="text-xs font-medium text-zinc-400">km/h</span>
            </div>
          </div>

          <div className="h-8 w-px bg-white/15" />

          <div>
            <div className="text-[11px] font-medium text-zinc-400">
              Altitude
            </div>
            <div className="flex items-baseline gap-1">
              <span className="font-mono text-2xl font-bold text-zinc-100 tabular-nums leading-none">
                {altitude}
              </span>
              <span className="text-xs font-medium text-zinc-400">m</span>
            </div>
          </div>
        </div>

        {/* Bottom-Center: Discreet Mouse Pointer Lock / Quick Controls Hint */}
        <div className="hidden md:flex items-center gap-3 bg-black/75 border border-white/15 rounded-lg px-3.5 py-2 text-xs text-zinc-300">
          {!gamepadConnected && !pointerLocked ? (
            <span className="flex items-center gap-1.5 text-zinc-200">
              <MousePointerClick className="h-3.5 w-3.5 text-purple-400" />
              Clique na tela para girar com o mouse
            </span>
          ) : pointerLocked ? (
            <span className="text-purple-300">Mouse ativo · Esc para pausar</span>
          ) : (
            <span className="text-purple-300">
              Y Câmera · A Turbo · L1/R1 Manobra · Start Pausa
            </span>
          )}
          <span className="text-zinc-600" aria-hidden="true">
            ·
          </span>
          <span className="text-zinc-400">
            WASD Mover · Espaço/Ctrl Altitude · Shift Turbo · Q/E Manobra
          </span>
        </div>

        {/* Bottom-Right: Turbo & Maneuver 360° Gauges */}
        <div className="bg-black/75 border border-white/15 rounded-lg px-4 py-2.5 min-w-[235px] space-y-2.5">
          {/* Turbo bar */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <Flame
                  className={`h-3.5 w-3.5 ${
                    isBoosting ? 'text-amber-400' : 'text-amber-500/80'
                  }`}
                />
                Turbo
              </span>
              <span className="font-mono font-semibold text-amber-400 tabular-nums">
                {boost}%
              </span>
            </div>
            <div className="h-2 w-full rounded bg-white/12 overflow-hidden">
              <div
                className={`h-full transition-transform duration-75 origin-left ${
                  isBoosting ? 'bg-amber-400' : 'bg-amber-500'
                }`}
                style={{ transform: `scaleX(${boost / 100})` }}
              />
            </div>
          </div>

          {/* Maneuver 360° Cooldown & Bonus Indicator */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="flex items-center gap-1.5 font-semibold text-zinc-200">
                <RotateCw className="h-3.5 w-3.5 text-purple-400" />
                Manobra 360°
              </span>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  maneuverBonusActive
                    ? 'text-amber-400'
                    : maneuverReady
                      ? 'text-purple-300'
                      : 'text-zinc-400'
                }`}
              >
                {maneuverBonusActive
                  ? '+50% Bônus ativo'
                  : maneuverReady
                    ? 'Pronta [Q / E]'
                    : 'Recarregando'}
              </span>
            </div>
            <div className="h-1.5 w-full rounded bg-white/12 overflow-hidden">
              <div
                className={`h-full transition-transform duration-75 origin-left ${
                  maneuverBonusActive ? 'bg-amber-400' : 'bg-purple-500'
                }`}
                style={{
                  transform: `scaleX(${Math.min(1, Math.max(0, maneuverCooldown))})`,
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
