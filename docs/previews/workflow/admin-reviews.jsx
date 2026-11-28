import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, Clock3 } from 'lucide-react';
import { readerProgress, reviewDateUS } from '@/lib/healthcarePlanReview';
import { sampleNurses, nurseReviewStamp } from './healthcare-plans';

export default function AdminReviews({plans}) {
  const [,refresh]=useState(0);
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    window.addEventListener('storage',update);
    window.addEventListener('focus',update);
    return ()=>{window.removeEventListener('storage',update);window.removeEventListener('focus',update)};
  },[]);
  const planIds=plans.map(p=>p.documentId);
  const rows=sampleNurses.map(nurse=>{
    const reviewed=Object.fromEntries(plans.map(plan=>{
      return [plan.documentId,nurseReviewStamp(plan,nurse)];
    }));
    return {...nurse,reviewed,...readerProgress({reviewed},planIds)};
  });
  return <section className="admin-reviews" aria-labelledby="team-reviews-title">
    <h3 id="team-reviews-title">Healthcare plan acknowledgments</h3>
    <p>{rows.filter(r=>r.done===r.total).length} of {rows.length} nurses have acknowledged all {plans.length} current plans.</p>
    {rows.map(row=><details key={row.name} open={row.activePreview || undefined}>
      <summary><strong>{row.name}</strong><span>{row.done}/{row.total} acknowledged</span><ChevronDown size={15}/></summary>
      <ul>{plans.map(p=>{
        const stamp=row.reviewed[p.documentId];
        return <li key={p.documentId}><span>{p.title}{p.revisionNumber>1&&<small> · v{p.revisionNumber}</small>}</span>{stamp?<small className="hcp-done"><Check size={14}/>Acknowledged · {reviewDateUS(stamp)}</small>:<small className="hcp-pending"><Clock3 size={14}/>Pending</small>}</li>;
      })}</ul>
    </details>)}
  </section>;
}
