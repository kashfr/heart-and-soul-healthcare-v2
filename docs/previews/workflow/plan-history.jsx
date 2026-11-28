import React from 'react';
import { planReviewHistory } from './healthcare-plans';

const easternTime=new Intl.DateTimeFormat('en-US',{
  year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',
  timeZone:'America/New_York',timeZoneName:'short',
});
function When({stamp}) {
  return <time dateTime={stamp}>{easternTime.format(new Date(stamp))}</time>;
}
export default function PlanHistory({plan}) {
  const versions=planReviewHistory(plan);
  const unknownVersions=plan.revisionNumber>versions.filter(v=>v.revisionNumber).length;
  return <section className="plan-history" aria-label="Review history">
    <h3>Review history</h3>
    {versions.map((row,i)=>{
      const current=i===0;
      const reviewed=row.reviews.filter(r=>r.reviewedAt);
      const title=row.revisionNumber?'Version '+row.revisionNumber:'Earlier revision · '+row.version.slice(0,8);
      return <div key={row.version} className="version-block">
        <h4>{title} <small>{current?'Current':'Superseded'}</small></h4>
        {row.publishedAt&&<p>Became current <When stamp={row.publishedAt}/></p>}
        <p>{current?row.reviews.length-reviewed.length+' pending':reviewed.length+' acknowledged'}</p>
        <ul>{row.reviews.map(r=><li key={r.name}><b>{r.name}</b>{r.reviewedAt?
          <span className="hcp-done">Acknowledged · <When stamp={r.reviewedAt}/></span>:
          <span className={current?'hcp-pending':''}>{current?'Pending review':'No acknowledgment recorded'}</span>}</li>)}</ul>
      </div>;
    })}
    {unknownVersions&&<p>Some older preview revisions have no saved version number. Known receipts are shown.</p>}
  </section>;
}
