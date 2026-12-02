'use client';

import { useMemo, useState } from 'react';
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, KeyboardSensor,
  useSensor, useSensors, useDroppable, closestCorners,
  type DragStartEvent, type DragOverEvent, type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext, useSortable, verticalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Phone, Mail, ChevronRight, ChevronDown } from 'lucide-react';
import {
  orderBetween, formatRelative, initials,
  REFERRAL_STAGES, STAGE_DESCRIPTION, STAGE_LABEL, SOURCE_LABEL,
  type Referral, type ReferralStage,
} from './types';
import styles from './Referrals.module.css';
import { compareInStage } from './types';
import ShareBadge from './ShareBadge';
import FitBadge from './FitBadge';
import PartnerMatchBadge from './PartnerMatchBadge';
import ProviderListBadge from './ProviderListBadge';

type Columns = Record<ReferralStage, Referral[]>;

const COLLAPSE_KEY = 'referrals-board-collapsed';

function buildColumns(referrals: Referral[]): Columns {
  const cols = {} as Columns;
  for (const stage of REFERRAL_STAGES) cols[stage] = [];
  for (const r of referrals) (cols[r.stage] ?? cols.new).push(r);
  for (const stage of REFERRAL_STAGES) {
    cols[stage].sort(compareInStage);
  }
  return cols;
}

interface Props {
  referrals: Referral[];
  onOpen: (referral: Referral, trigger: HTMLElement) => void;
  onMove: (id: string, stage: ReferralStage, order: number) => void;
}

export default function ReferralBoard({ referrals, onOpen, onMove }: Props) {
  // Columns are derived purely from props. Moves are persisted optimistically by
  // the parent (which updates `referrals` synchronously), so the board re-renders
  // into the new arrangement without holding its own copy of the data.
  const columns = useMemo(() => buildColumns(referrals), [referrals]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<ReferralStage | null>(null);

  // Which stage columns are collapsed (header + count only). Closed starts
  // collapsed so finished/archived referrals don't dominate the board; the
  // choice persists. Drag-to-close still works onto a collapsed column.
  const [collapsed, setCollapsed] = useState<Set<ReferralStage>>(() => {
    if (typeof window === 'undefined') return new Set<ReferralStage>(['closed']);
    try {
      const saved = localStorage.getItem(COLLAPSE_KEY);
      if (saved) return new Set(JSON.parse(saved) as ReferralStage[]);
    } catch {
      /* ignore */
    }
    return new Set<ReferralStage>(['closed']);
  });

  const toggleCollapsed = (stage: ReferralStage) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(stage)) next.delete(stage);
      else next.add(stage);
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findColumn = (cardId: string): ReferralStage | null => {
    for (const stage of REFERRAL_STAGES) {
      if (columns[stage].some((r) => r.id === cardId)) return stage;
    }
    return null;
  };

  const resolveColumn = (overId: string): ReferralStage | null =>
    (REFERRAL_STAGES as string[]).includes(overId)
      ? (overId as ReferralStage)
      : findColumn(overId);

  const activeCard = activeId ? columns[findColumn(activeId) ?? 'new']?.find((r) => r.id === activeId) : null;

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { over } = event;
    setOverColumn(over ? resolveColumn(String(over.id)) : null);
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setOverColumn(null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    setOverColumn(null);
    if (!over) return;

    const cardId = String(active.id);
    const overId = String(over.id);
    if (cardId === overId) return;

    const sourceCol = findColumn(cardId);
    if (!sourceCol) return;
    const targetCol = resolveColumn(overId);
    if (!targetCol) return;

    const card = columns[sourceCol].find((r) => r.id === cardId);
    if (!card) return;

    const targetSansActive = columns[targetCol].filter((r) => r.id !== cardId);
    let insertIndex: number;
    if (overId === targetCol) {
      insertIndex = targetSansActive.length;
    } else {
      const overIndex = targetSansActive.findIndex((r) => r.id === overId);
      insertIndex = overIndex === -1 ? targetSansActive.length : overIndex;
    }

    const before = targetSansActive[insertIndex - 1]?.order;
    const after = targetSansActive[insertIndex]?.order;
    const newOrder = orderBetween(before, after);

    // No-op if nothing actually changed (same column, same neighbors).
    if (targetCol === sourceCol && card.order === newOrder) return;

    onMove(cardId, targetCol, newOrder);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className={styles.board}>
        {REFERRAL_STAGES.map((stage) => (
          <Column
            key={stage}
            stage={stage}
            cards={columns[stage]}
            isOver={overColumn === stage}
            collapsed={collapsed.has(stage)}
            onToggle={() => toggleCollapsed(stage)}
            onOpen={onOpen}
          />
        ))}
      </div>
      <DragOverlay>
        {activeCard ? <CardView referral={activeCard} dragging /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  stage, cards, isOver, collapsed, onToggle, onOpen,
}: {
  stage: ReferralStage;
  cards: Referral[];
  isOver: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onOpen: (r: Referral, trigger: HTMLElement) => void;
}) {
  const { setNodeRef } = useDroppable({ id: stage });
  return (
    <section className={styles.stage}>
      <button
        type="button"
        onClick={onToggle}
        className={styles.stageHeader}
        aria-expanded={!collapsed}
        title={collapsed ? `Expand ${STAGE_LABEL[stage]}` : STAGE_DESCRIPTION[stage]}
      >
        <strong>{STAGE_LABEL[stage]}</strong>
        <span>{cards.length}</span>
        {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
      </button>
      <div ref={setNodeRef} className={styles.stageBody} data-over={isOver}>
        {!collapsed && (
          <>
            <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
              {cards.map((card) => (
                <SortableCard key={card.id} referral={card} onOpen={onOpen} />
              ))}
            </SortableContext>
            {cards.length === 0 && <p className={styles.empty}>No referrals</p>}
          </>
        )}
      </div>
    </section>
  );
}

function SortableCard({
  referral, onOpen,
}: {
  referral: Referral;
  onOpen: (r: Referral, trigger: HTMLElement) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: referral.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={(e) => onOpen(referral, e.currentTarget)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isDragging) {
          e.preventDefault();
          onOpen(referral, e.currentTarget);
        } else {
          listeners?.onKeyDown?.(e);
        }
      }}
      aria-label={`Open referral from ${referral.clientName || 'unknown'}`}
    >
      <CardView referral={referral} />
    </div>
  );
}

function CardView({ referral, dragging }: { referral: Referral; dragging?: boolean }) {
  return (
    <div className={styles.card} data-dragging={dragging}>
      <div className={styles.source}>
        <span>{SOURCE_LABEL[referral.source] ?? referral.source}</span>
        <span>{formatRelative(referral.submittedAt)}</span>
      </div>
      <strong className={styles.name}>
        {referral.clientName || 'Referral'}
        {referral.assigneeName && (
          <span className={styles.assignee} title={`Assigned to ${referral.assigneeName}`} aria-label={`Assigned to ${referral.assigneeName}`}>
            {initials(referral.assigneeName)}
          </span>
        )}
      </strong>
      {referral.program && <span>{referral.program}</span>}
      <div className={styles.contact}>
        {referral.clientPhone ? (
          <><Phone size={13} /> {referral.clientPhone}</>
        ) : referral.clientEmail ? (
          <><Mail size={13} /> {referral.clientEmail}</>
        ) : referral.county || '—'}
      </div>
      <div className={styles.badges}>
        <FitBadge referral={referral} />
        <PartnerMatchBadge referral={referral} />
        <ShareBadge summary={referral.shareSummary} />
        <ProviderListBadge referral={referral} />
      </div>
    </div>
  );
}
