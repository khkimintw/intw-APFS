'use client';
import { useState } from 'react';
import Icon from './Icons';

// 끌어서 놓기 기본 부품. 마우스 없이 쓰는 사람을 위해 항상 "이동" 선택창(MovePicker)을 함께 둔다.
let dragging = null;
export function DragItem({ payload, disabled, className = '', children, label }) {
  const [active, setActive] = useState(false);
  if (disabled) return <div className={className}>{children}</div>;
  return <div className={`${className} draggable${active ? ' dragging' : ''}`} draggable
    onDragStart={event => { dragging = payload; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', JSON.stringify(payload)); setActive(true); }}
    onDragEnd={() => { dragging = null; setActive(false); }} aria-roledescription="끌 수 있는 카드" aria-label={label}>{children}</div>;
}
export function DropZone({ onDrop, accept, className = '', children, label }) {
  const [over, setOver] = useState(false);
  return <div className={`${className} dropzone${over ? ' over' : ''}`} aria-label={label}
    onDragOver={event => { if (dragging && (!accept || accept(dragging))) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (!over) setOver(true); } }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(false); }}
    onDrop={event => { event.preventDefault(); setOver(false); const payload = dragging; dragging = null; if (payload && (!accept || accept(payload))) onDrop(payload); }}>{children}</div>;
}
export function Grip() { return <span className="grip" aria-hidden="true"><Icon name="grip" size={16} /></span>; }

// 끌기 대신 쓰는 이동 선택창
export function MovePicker({ options, current, onPick, label = '이동', disabled }) {
  return <label className="move-picker"><span className="sr-only">{label}</span>
    <select value="__pick" disabled={disabled} onChange={event => { const value = event.target.value; event.target.value = '__pick'; if (value !== '__pick') onPick(value === '__none' ? null : value === '__empty' ? '' : value); }} aria-label={label}>
      <option value="__pick">{label}…</option>
      {options.map(option => <option key={option.value ?? '__none'} value={option.value === null ? '__none' : option.value === '' ? '__empty' : option.value} disabled={option.value === current}>{option.label}{option.value === current ? ' (현재)' : ''}</option>)}
    </select></label>;
}
