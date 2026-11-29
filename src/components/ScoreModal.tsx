import React, { useState } from 'react';
import { X, Check, Minus, Plus } from 'lucide-react';

interface ScoreModalProps {
  title: string;
  team1Label: string;
  team2Label: string;
  targetPoints: number;
  initialScore1: number | null;
  initialScore2: number | null;
  onClose: () => void;
  onSave: (score1: number, score2: number) => Promise<void>;
}

export const ScoreModal: React.FC<ScoreModalProps> = ({
  title,
  team1Label,
  team2Label,
  targetPoints = 24,
  initialScore1,
  initialScore2,
  onClose,
  onSave,
}) => {
  const [score1, setScore1] = useState<number>(initialScore1 ?? 12);
  const [score2, setScore2] = useState<number>(initialScore2 ?? 12);
  const [hasPicked, setHasPicked] = useState<boolean>(
    initialScore1 !== null && initialScore2 !== null
  );
  const [saving, setSaving] = useState(false);

  const pickTeam1Score = (val: number) => {
    setScore1(val);
    setScore2(Math.max(0, targetPoints - val));
    setHasPicked(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(score1, score2);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const numbers = Array.from({ length: targetPoints + 1 }, (_, i) => i);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-slate-900 border-t sm:border border-slate-800 p-5 pb-safe shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-white">{title}</h3>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scoreboard Preview */}
        <div className="grid grid-cols-7 items-center gap-2 bg-slate-950 border border-slate-800 rounded-2xl p-4 mb-4">
          <div className="col-span-3 text-center">
            <div className="text-xs text-emerald-400 font-medium mb-1 truncate">
              {team1Label}
            </div>
            <div className="flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setScore1(Math.max(0, score1 - 1));
                  setHasPicked(true);
                }}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 active:scale-95"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-3xl font-extrabold tabular-nums text-white w-11">
                {score1}
              </span>
              <button
                type="button"
                onClick={() => {
                  setScore1(score1 + 1);
                  setHasPicked(true);
                }}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="col-span-1 text-center text-slate-500 font-bold text-xl">:</div>

          <div className="col-span-3 text-center">
            <div className="text-xs text-sky-400 font-medium mb-1 truncate">
              {team2Label}
            </div>
            <div className="flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setScore2(Math.max(0, score2 - 1));
                  setHasPicked(true);
                }}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 active:scale-95"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-3xl font-extrabold tabular-nums text-white w-11">
                {score2}
              </span>
              <button
                type="button"
                onClick={() => {
                  setScore2(score2 + 1);
                  setHasPicked(true);
                }}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* One-tap quick picker for Team 1 (auto-fills Team 2 = 24 - X) */}
        <div className="mb-4">
          <div className="text-xs text-slate-400 mb-2 text-center">
            Нажмите очки пары <span className="text-emerald-400 font-semibold">{team1Label}</span> (второй паре подставится остаток от {targetPoints}):
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {numbers.map((n) => {
              const selected = hasPicked && score1 === n && score2 === targetPoints - n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => pickTeam1Score(n)}
                  className={`py-2.5 rounded-xl font-bold text-sm tabular-nums transition active:scale-95 ${
                    selected
                      ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/25'
                      : n === targetPoints / 2
                      ? 'bg-slate-800/90 text-amber-300 border border-amber-500/30'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-base flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-[0.99] transition"
        >
          <Check className="w-5 h-5" />
          {saving ? 'Сохраняем...' : `Сохранить счёт ${score1} : ${score2}`}
        </button>
      </div>
    </div>
  );
};
