import React from 'react';

const DAYS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 7, label: 'CN' },
];

export const ALL_DAYS = DAYS.map(({ value }) => value);

export default function ScheduleDaysField({ days = ALL_DAYS, onChange, disabled = false }) {
  const selected = new Set(days);

  const toggleDay = (day, checked) => {
    const next = new Set(selected);
    if (checked) next.add(day);
    else next.delete(day);
    onChange([...next].sort((a, b) => a - b));
  };

  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 block text-xs font-semibold text-slate-600">Ngày áp dụng</legend>
      <div className="flex flex-wrap gap-2">
        {DAYS.map(({ value, label }) => (
          <label key={value} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={selected.has(value)}
              onChange={(event) => toggleDay(value, event.target.checked)}
              className="h-3.5 w-3.5"
            />
            {label}
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-slate-400">T2–T7 và Chủ nhật; ngày được lưu theo giờ Việt Nam.</p>
    </fieldset>
  );
}
