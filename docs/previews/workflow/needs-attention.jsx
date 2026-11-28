import React, { useEffect, useState } from 'react';
import { ArrowRight, CalendarCheck, CalendarDays, Check, MessagesSquare } from 'lucide-react';
import { HANDOFF_TEXT_MAX, isPendingFor, normalizeHandoffText, summarizeAcks } from '@/lib/handoffShared';
import { sampleDate, shortDate } from './roster';

import { sampleNurses } from './healthcare-plans';

const completedVisit = {date:'2026-11-22', time:'9:00 AM', type:'Home visit', nurse:'Jordan Price, LPN'};
const handoffs = [
  {
    id:'visit-questions', author:'Morgan Bell, RN', posted:'Nov 25 · 3:10 PM',
    text:'Evelyn put her questions for the supervisory visit in her blue folder. Please review them with her at the start of the visit.',
    recipients:{leah:'Leah Chen, RN', jordan:'Jordan Price, LPN'}, alreadyRead:['jordan'],
  },
  {
    id:'activity-choice', author:'Jordan Price, LPN', posted:'Nov 22 · 10:05 AM',
    text:'Evelyn would like to choose which morning activity to do first. Please ask her preference at the next home visit.',
    recipients:{leah:'Leah Chen, RN', morgan:'Morgan Bell, RN'}, alreadyRead:[],
  },
];
const stamp = new Intl.DateTimeFormat('en-US', {
  month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit', timeZone:'America/New_York',
});
function postPrefix(clientId) { return 'hshc-preview-handoff-post/'+clientId+'/'; }
function receiptKey(clientId,id,nurseId) { return 'hshc-preview-handoff/'+clientId+'/'+id+'/'+nurseId; }

function handoffsFor(clientId) {
  const prefix=postPrefix(clientId);
  const posted=Object.keys(localStorage).filter(key=>key.startsWith(prefix))
    .map(key=>JSON.parse(localStorage.getItem(key))).filter(Boolean)
    .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  return [...posted,...handoffs].map(h=>{
    const recipientIds=Object.keys(h.recipients);
    const receipts=Object.fromEntries(recipientIds.map(id=>[id,localStorage.getItem(receiptKey(clientId,h.id,id))]));
    const pendingIds=recipientIds.filter(id=>!receipts[id] && !h.alreadyRead.includes(id));
    return {...h,recipientIds,recipientNames:h.recipients,pendingIds,receipts};
  });
}

function HandoffComposer({onPost,onCancel}) {
  const [text,setText]=useState('');
  const [selected,setSelected]=useState(()=>sampleNurses.map(n=>n.id));
  const ready=normalizeHandoffText(text) && selected.length>0;
  function submit(event) {
    event.preventDefault();
    if (ready) onPost(normalizeHandoffText(text),selected);
  }
  return <form className="handoff-compose" onSubmit={submit}>
    <label htmlFor="handoff-message">Handoff for Evelyn</label>
    <textarea id="handoff-message" autoFocus required rows={3} maxLength={HANDOFF_TEXT_MAX} value={text} onChange={e=>setText(e.target.value)}/>
    <fieldset><legend>Recipients · {selected.length===sampleNurses.length?'Whole care team':selected.length+' of '+sampleNurses.length+' nurses'}</legend>{sampleNurses.map(n=><label key={n.id}>
      <input type="checkbox" value={n.id} checked={selected.includes(n.id)}
        onChange={e=>setSelected(e.target.checked?[...selected,n.id]:selected.filter(id=>id!==n.id))}/>{n.name}
    </label>)}</fieldset>
    <div><button type="submit" className="button primary" disabled={!ready}>Post handoff</button>
      <button type="button" className="plain" onClick={onCancel}>Cancel</button></div>
  </form>;
}
function HandoffItem({handoff:h,admin,onAcknowledge}) {
  const {acknowledged,total}=summarizeAcks(h);
  return <article className="handoff-item">
    <div className="handoff-by"><b>{h.author}</b><small>{h.createdAt?stamp.format(new Date(h.createdAt)):h.posted} ET</small></div>
    <p>{h.text}</p>
    {admin?<div className="handoff-receipts"><b>{acknowledged} of {total} acknowledged</b>
      <ul>{h.recipientIds.map(id=><li key={id}><span>{h.recipients[id]}</span>
        <small className={isPendingFor(h,id)?'pending':'acknowledged'}>{isPendingFor(h,id)?'Pending':'Acknowledged'}
          {h.receipts[id]?' · '+stamp.format(new Date(h.receipts[id]))+' ET':''}</small></li>)}</ul></div>:
      <button className="button" onClick={()=>onAcknowledge(h)}><Check size={14}/>Acknowledge</button>}
  </article>;
}
export function LastVisitDetails() {
  return <><div className="detail-row"><small>Completed visit</small><b>{shortDate(completedVisit.date)} · {completedVisit.time} · {completedVisit.nurse}</b></div>
    <p>Evelyn discussed her morning routine and shared her preferences for the next home visit.</p></>;
}
export default function NeedsAttention({person,admin,nurseId='leah',onSchedule,onLastVisit}) {
  const [,refresh]=useState(0);
  const [error,setError]=useState('');
  const [composing,setComposing]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    window.addEventListener('storage',update);
    return ()=>window.removeEventListener('storage',update);
  },[]);
  const all=handoffsFor(person.id);
  const unread=all.filter(h=>admin?h.pendingIds.length>0:isPendingFor(h,nurseId));
  const completed=admin?all.filter(h=>!h.pendingIds.length):[];
  function post(text,selected) {
    const recipients=Object.fromEntries(sampleNurses.filter(n=>selected.includes(n.id)).map(n=>[n.id,n.name]));
    try {
      const id=crypto.randomUUID();
      const handoff={id,text,author:'Avery Taylor · Administrator',createdAt:new Date().toISOString(),recipients,alreadyRead:[]};
      localStorage.setItem(postPrefix(person.id)+id,JSON.stringify(handoff));
      setComposing(false);setError('');setNotice('Handoff posted to '+Object.values(recipients).join(' and ')+'.');
    } catch {setError('Could not save the preview handoff. Please try again.')}
  }
  function acknowledge(h) {
    try {
      localStorage.setItem(receiptKey(person.id,h.id,nurseId),new Date().toISOString());
      setError('');refresh(n=>n+1);
    } catch {setError('Could not save the sample acknowledgment. Please try again.')}
  }
  return <section className="sheet attention" aria-labelledby="attention-heading">
    <header className="attention-head"><h2 id="attention-heading">Needs attention</h2><small>Visits as of {shortDate(sampleDate)}</small></header>
    <div className="visit-pair">
      <div><div className="kicker"><CalendarCheck size={16}/>Last completed visit</div>
        <b>{shortDate(completedVisit.date,{weekday:'short',month:'short',day:'numeric'})} · {completedVisit.time}</b>
        <small>{completedVisit.type} · {completedVisit.nurse}</small>
        <button className="plain" onClick={onLastVisit}>Visit summary <ArrowRight size={13}/></button></div>
      <div><div className="kicker"><CalendarDays size={16}/>Next scheduled visit</div>
        <b>{shortDate(person.visit,{weekday:'short',month:'short',day:'numeric'})} · {person.time}</b>
        <small>{person.visitType} · Leah Chen, RN</small>
        <button className="plain" onClick={onSchedule}>View schedule <ArrowRight size={13}/></button></div>
    </div>
    <div className="handoff-heading"><MessagesSquare size={16}/><h3>{admin?'Unread team handoffs':'Your unread handoffs'}</h3><span aria-live="polite">{unread.length} unread</span></div>
    {admin&&<div className="handoff-admin-tools">
      {!composing&&<button className="button primary" onClick={()=>{setNotice('');setComposing(true)}}>New handoff</button>}
      {composing&&<HandoffComposer onPost={post} onCancel={()=>{setComposing(false);setError('')}}/>}
      {notice&&<small role="status">{notice}</small>}
    </div>}
    {unread.map(h=><HandoffItem key={h.id} handoff={h} admin={admin} onAcknowledge={acknowledge}/>)}
    {!unread.length&&<p className="handoff-clear"><Check size={16}/>{admin?'All team handoffs have been acknowledged.':'You’re caught up on Evelyn’s handoffs.'}</p>}
    {completed.length>0&&<details className="handoff-history"><summary>Acknowledged handoffs ({completed.length})</summary>
      {completed.map(h=><HandoffItem key={h.id} handoff={h} admin/>)}</details>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
