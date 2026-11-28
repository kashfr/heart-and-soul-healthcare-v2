import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ClipboardCheck, X } from 'lucide-react';
import { buildHcpReviewMeta, pendingPlans, reviewDateUS } from '@/lib/healthcarePlanReview';
import { adminDocumentsUrl, healthcarePlansFor, receiptFor, recordAction, restartSampleReviews } from './healthcare-plans';
import { shortDate } from './roster';

export default function HealthcarePlansPanel({patientId,setValue}) {
  const [revision, refresh] = useState(0);
  const [reading, setReading] = useState(null);
  const [error,setError] = useState('');
  const dialog = useRef(null);
  const plans = React.useMemo(()=>healthcarePlansFor(patientId).map(p=>({...p,...receiptFor(p)})),[patientId,revision]);
  const pending = pendingPlans(plans);
  const current = plans.find(p=>p.version===reading?.version && p.documentId===reading?.documentId);
  useEffect(()=>{setValue('hcpReviewMeta',buildHcpReviewMeta(plans));},[plans,setValue]);
  useEffect(()=>{if(reading)dialog.current?.showModal()},[reading]);
  useEffect(()=>{
    const sync=()=>refresh(n=>n+1);
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[]);
  useEffect(()=>{
    if(reading && !current) {
      setReading(null);
      setError('This plan was replaced. Open the new version to review it.');
    }
  },[reading,current]);
  if(!plans.length)return null;
  function update(p,action) {
    try {recordAction(p,action);refresh(n=>n+1);setError('');return true}
    catch (err) {setError(err.message || 'Could not record this action. Open the plan and try again.');return false}
  }
  function open(p) {
    if(update(p,'openedAt'))setReading({documentId:p.documentId,version:p.version});
  }
  function closeReader() {
    dialog.current?.close();
    setReading(null);
  }
  function acknowledge(p) {
    if(update(p,'reviewedAt'))closeReader();
  }
  return <section id="hcpPanel" className="hcp-review" aria-labelledby="hcp-heading" tabIndex={-1}>
    <div className="hcp-title"><ClipboardCheck size={20}/><h3 id="hcp-heading">Healthcare plan review</h3></div>
    <div className="hcp-view-links"><small>Evelyn Morgan · Reviewing as Leah Chen, RN</small><a href={adminDocumentsUrl}>View admin preview</a></div>
    <div className="hcp-progress" role="status"><strong>{pending.length ? pending.length+' awaiting your review' : 'All healthcare plans reviewed'}</strong><span>{plans.length-pending.length} of {plans.length} reviewed</span></div>
    <progress aria-label="Healthcare plans reviewed" value={plans.length-pending.length} max={plans.length}/>
    <p className="hcp-help">Open each new or updated plan and acknowledge it after reading. Your acknowledgment applies to this version across shifts.</p>
    <ul>{plans.map(p=><li key={p.documentId}>
      <div><b>{p.title}</b><small>{shortDate(p.docDate)} · <span className={p.reviewedAt?'hcp-done':'hcp-pending'}>{p.reviewedAt?'Reviewed '+reviewDateUS(p.reviewedAt):p.openedAt?'Opened · awaiting acknowledgment':p.revisionNumber>1?'Updated · needs review':'Needs review'}</span></small></div>
      <div className="hcp-actions"><button className="button" type="button" onClick={()=>open(p)}><BookOpen size={14}/>{p.reviewedAt?'Read again':'Open plan'}</button>
      </div>
    </li>)}</ul>
    {error&&<p role="alert">{error}</p>}
    {plans.some(p=>(!p.previousReceipt||p.revisionNumber>1)&&p.openedAt)&&<button type="button" className="hcp-reset" onClick={()=>{restartSampleReviews();refresh(n=>n+1)}}>Restart sample reviews</button>}
    {current&&<dialog key={current.documentId} ref={dialog} aria-labelledby="hcp-reader-heading" className="hcp-reader" onCancel={e=>{e.preventDefault();closeReader()}}>
      <div className="drawer"><header><div className="kicker"><BookOpen size={15}/>Healthcare plan</div><button type="button" className="icon-button" aria-label="Close plan" onClick={closeReader}><X size={17}/></button></header>
      <h2 id="hcp-reader-heading">{current.title}</h2><p>Evelyn Morgan · DEMO-014<br/>Plan dated {shortDate(current.docDate)} · Version {current.revisionNumber}</p>
      {current.revisionText&&<section><h3>Updated in version {current.revisionNumber}</h3><p>{current.revisionText}</p></section>}
      {[['Goal',current.goal],['Client preferences',current.preferences],['Visit documentation',current.documentation]].map(([label,body])=><section key={label}><h3>{label}</h3><p>{body}</p></section>)}
      <div className="hcp-receipt">{current.reviewedAt?<><Check size={15}/>Reviewed by Leah Chen, RN · {reviewDateUS(current.reviewedAt)}</>:
        <><p>Acknowledge this sample plan as <strong>Leah Chen, RN</strong>.</p><button type="button" className="button primary" disabled={!current.openedAt} onClick={()=>acknowledge(current)}><Check size={16}/>I have read this plan</button></>}</div></div>
    </dialog>}
  </section>;
}
