import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, CalendarDays, Check, ChevronDown, ChevronRight, ClipboardList, FileText, Files, HeartPulse, LayoutDashboard, Menu, NotebookPen, Pill, Search, ShieldAlert, SlidersHorizontal, Stethoscope, UsersRound, X } from 'lucide-react';
import logo from '../../../public/images/logo-2026.webp';
import { clients, noteUrl, readDraft, recordUrl, shortDate } from './roster';
import { adminDocumentsUrl, reviewClientId, sampleNurses, healthcarePlansFor, receiptFor, replaceSamplePlan, reviewUrl } from './healthcare-plans';
import NeedsAttention, { LastVisitDetails } from './needs-attention';
import PlanHistory from './plan-history';
import AdminReviews from './admin-reviews';
import ProgressNote from './note';
import './workspace.css';

const directory = '/admin/clients';
const pathname = location.pathname.replace(/\/$/, '');
const params = new URLSearchParams(location.search);
const isNote = pathname === '/progress-note';
const isHome = pathname === '/admin';
const isDrafts = pathname === '/admin/in-progress';
const chartType = pathname.startsWith('/admin/mar/') ? 'MAR' : pathname.startsWith('/admin/treatments/') ? 'TAR' : '';
const chartUrl = (c, type) => '/admin/'+(type==='MAR'?'mar':'treatments')+'/'+c.id;
const requestedId = isNote ? params.get('patient') : (chartType || pathname.startsWith(directory+'/')) ? pathname.split('/').at(-1) : null;
const client = clients.find(c => c.id === requestedId);
const adminView = client?.id===reviewClientId && !isNote && !chartType && params.get('view')==='admin';
const inboxNurse = client?.id===reviewClientId && pathname===directory+'/'+client.id && !adminView
  ? sampleNurses.find(n=>n.id===params.get('handoffInbox')) : null;
const adminOverviewUrl=directory+'/'+reviewClientId+'?tab=Overview&view=admin';
const initials = name => name.split(' ').map(n => n[0]).join('');
const upcoming = clients.filter(c=>c.visit <= '2026-11-28');
const drafts = clients.filter(c => readDraft(c));
function Face({person,large=false}) {
  return <span aria-hidden="true" className={'face tone-'+(clients.indexOf(person)%3)+(large?' large':'')}>{initials(person.name)}</span>;
}
function DraftLink({person}) {
  return <a className="button primary" href={noteUrl(person)}><NotebookPen size={16}/>{readDraft(person)?'Resume progress note':'New progress note'}</a>;
}
function Dialog({title,children,onClose}) {
  const ref = useRef(null);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return ()=>dialog.close()},[]);
  return <dialog ref={ref} onClose={onClose} onClick={e=>{if(e.target===ref.current)e.currentTarget.close()}} aria-label={title}>
    <div className="drawer"><header><h2>{title}</h2><button aria-label="Close" className="icon-button" onClick={()=>ref.current.close()}><X size={18}/></button></header>{children}</div></dialog>;
}
function Shell({children}) {
  const [opened,setOpened] = useState(false);
  const nav = <><img className="brand" alt="Heart and Soul Healthcare" src={logo}/><nav aria-label="Main navigation"><div className="nav-cap">Workspace</div>
    {[[LayoutDashboard,'Dashboard','/admin',isHome],[UsersRound,'Clients',directory,!isHome&&!isDrafts]].map(([Icon,label,url,active])=><a key={url} className={'nav-link '+(active?'selected':'')} href={url} aria-current={active?'page':undefined}><Icon size={17}/>{label}</a>)}
    {!adminView&&!inboxNurse&&<><div className="nav-cap">Clinical work</div><a className={'nav-link '+(isDrafts?'selected':'')} href="/admin/in-progress"><NotebookPen size={17}/>In-progress notes <small>{drafts.length}</small></a></>}</nav>
    <div className="staff"><span className="face">{adminView?'AT':inboxNurse?initials(inboxNurse.name.split(',')[0]):'LC'}</span><div><b>{adminView?'Avery Taylor':(inboxNurse?.name||'Leah Chen, RN')}</b><small>{adminView?'Administrator':inboxNurse?'Nurse handoff preview':'Registered nurse'}</small></div></div></>;
  const label=isNote?'Progress note':isHome?'Dashboard':isDrafts?'In-progress notes':'Directory';
  useEffect(()=>{document.title=(client?client.name+' · ':'')+(chartType || (client&&!isNote?'Client record':label))+' · Design preview'},[label]);
  return <div className="shell"><aside className="rail">{nav}</aside>{opened&&<Dialog title="Navigation" onClose={()=>setOpened(false)}>{nav}</Dialog>}
    <main><div className="top"><div className="crumb"><button className="mobile-menu icon-button" aria-label="Open navigation" onClick={()=>setOpened(true)}><Menu size={18}/></button>
    <a href={directory}>Clients</a><ChevronRight/>{client?<><a href={inboxNurse?location.href:adminView?adminDocumentsUrl:recordUrl(client)}>{client.name}</a>{(isNote||chartType)&&<><ChevronRight/>{chartType||'Progress note'}</>}</>:label}</div><span className="preview">{adminView?'Admin preview · Fictional data':'Fictional data'}</span></div>
    <div className="workspace">{children}</div></main></div>;
}
function Roster({list=clients,title='Clients'}) {
  const [scope,setScope]=useState('All clients'), [query,setQuery]=useState(''), [program,setProgram]=useState(''), [filters,setFilters]=useState(false);
  const choices=[['All clients',list],['Upcoming visits',list.filter(c=>upcoming.includes(c))],['With drafts',list.filter(c=>drafts.includes(c))]];
  const visible=choices.find(([name])=>name===scope)[1].filter(c=>(!program||program===c.program)&&[c.name,c.mrn,c.city,c.dob,c.diagnosis].some(s=>s.toLowerCase().includes(query.toLowerCase().trim())));
  return <><header className="page-title"><div><h1>{title}</h1><p>{list.length} {list.length===1?'client':'clients'} {title==='Clients'?'on your care team':'with a saved preview note'}</p></div></header>
  <section className="sheet"><div className="list-tabs">{choices.map(([label,rows])=><button key={label} aria-pressed={scope===label} onClick={()=>setScope(label)}>{label}<span>{rows.length}</span></button>)}</div>
  <div className="tools"><label className="search"><Search size={17}/><input type="search" aria-label="Search clients" placeholder="Search by client, record number or diagnosis" value={query} onChange={e=>setQuery(e.target.value)}/></label>
  <button className="button" aria-expanded={filters} onClick={()=>setFilters(!filters)}><SlidersHorizontal size={15}/>Filters{program?' · 1':''}</button></div>
  {filters&&<label className="filter-line">Program <select value={program} onChange={e=>setProgram(e.target.value)}><option value="">All programs</option>{[...new Set(clients.map(c=>c.program))].map(p=><option key={p}>{p}</option>)}</select></label>}
  {scope==='Upcoming visits'&&<div className="caption">Visits scheduled Nov 27–28, 2026</div>}
  <table className="roster"><thead><tr><th>Client</th><th className="wide">Program / service</th><th>Next visit</th><th className="wide">Charts</th><th><span className="sr">Open record</span></th></tr></thead><tbody>{visible.map(c=><tr key={c.id}><td><a className="name-link" href={recordUrl(c)}><Face person={c}/><span><b>{c.name}</b><small>{c.mrn} · {c.age} yrs<span className="dob"> · DOB {shortDate(c.dob)}</span></small></span></a></td><td className="wide"><b>{c.program}</b><small>{c.service}</small></td><td><b>{shortDate(c.visit,{weekday:'short',month:'short',day:'numeric'})}</b><small>{c.time}</small></td><td className="wide"><div className="chart-links"><a href={chartUrl(c,'MAR')}>MAR</a><a href={chartUrl(c,'TAR')}>TAR</a></div></td><td><a className="open-row" href={recordUrl(c)} aria-label={'Open record for '+c.name}><ArrowRight size={16}/></a></td></tr>)}</tbody></table>
  {!visible.length&&<p className="empty">No clients match this view.</p>}<footer className="table-foot">{visible.length} of {list.length} clients</footer></section></>;
}
function Dashboard() {
 return <><header className="page-title"><div><h1>Dashboard</h1><p>Thursday, November 26, 2026</p></div></header><div className="summary-grid">
 <section className="sheet inset"><h2>In-progress notes</h2>{drafts.length?drafts.map(c=><p key={c.id}><a href={noteUrl(c)}>{c.name} · Resume draft</a></p>):<p>No preview drafts yet.</p>}<a href={directory}>Open client directory →</a></section>
 <section className="sheet inset"><h2>Upcoming visits</h2>{upcoming.map(c=><a key={c.id} className="detail-row" href={recordUrl(c)}><b>{c.name}</b><small>{shortDate(c.visit,{month:'short',day:'numeric'})} · {c.time}</small></a>)}</section></div></>;
}
function Pair({label,children}) {return <div className="detail-row"><small>{label}</small><b>{children}</b></div>}
const docTypes=['Service Plan','Healthcare Plan','Visit Note','Consent'];
function sampleDocs(c) {
  return [
    ...healthcarePlansFor(c.id).filter(p=>!p.previousReceipt).map(p=>[p.title,docTypes[1],shortDate(p.docDate)]),
    ['Signed service plan',docTypes[0],'Nov 24, 2026'],
    [c.id==='demo-014'?'Fall prevention plan':'Individual healthcare plan',docTypes[1],'Nov 23, 2026'],
    ['Home visit summary',docTypes[2],'Nov 22, 2026'],
    ['Release of information',docTypes[3],'Nov 18, 2026'],
  ];
}
function PlanReplacement({plan,onReplace}) {
  const [revision,setRevision]=useState('At the next visit, ask Evelyn which parts of this plan she would like to discuss and record her feedback in the handoff.');
  const [error,setError]=useState('');
  function submit(e) {
    e.preventDefault();
    try {
      const updated=replaceSamplePlan(plan,revision);
      onReplace(plan.title,updated.revisionNumber);
    } catch(err) {setError(err.message)}
  }
  return <form className="replacement-form" onSubmit={submit}>
    <label>Sample revision for version {plan.revisionNumber+1}
      <textarea required value={revision} onChange={e=>setRevision(e.target.value)}/>
    </label>
    <p>Each nurse will need to open and acknowledge this version.</p>
    {error&&<p role="alert">{error}</p>}
    <button className="button primary" disabled={!revision.trim()}>Replace with sample revision</button>
  </form>;
}
function ClientRecord({person:c}) {
  const [tab,setTab]=useState(params.get('tab')||'Overview'),[dialog,setDialog]=useState(()=>adminView&&params.get('history')==='falls'?'Fall prevention plan':''),[q,setQ]=useState(''),[type,setType]=useState('');
  const [,refresh]=useState(0);
  const [replacementNotice,setReplacementNotice]=useState('');
  useEffect(()=>{
    const sync=()=>refresh(n=>n+1);
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[]);
  function replaced(title,rev) {
    setDialog(title);
    requestAnimationFrame(()=>window.document.querySelector('dialog .plan-history')?.scrollIntoView({block:'start'}));
    setReplacementNotice(title+' · Version '+rev+' now requires acknowledgment from each nurse.');
  }
  const docs=sampleDocs(c), document=docs.find(([title])=>title===dialog);
  const plans=healthcarePlansFor(c.id);
  const pending=plans.filter(p=>!receiptFor(p).reviewedAt).length;
  const displayedPlan=plans.find(p=>p.title===dialog);
  const changeTab=t=>{setTab(t);history.replaceState(null,'',recordUrl(c)+'?tab='+encodeURIComponent(t)+(adminView?'&view=admin':''))};
  const profile=<><Pair label="Client">{c.name} · {c.mrn}</Pair><Pair label="Date of birth">{shortDate(c.dob)} · {c.age} yrs</Pair><Pair label="Diagnosis">{c.diagnosis}</Pair><Pair label="Allergy record">{c.allergies}</Pair><Pair label="Service address">{c.street}, {c.city}, GA</Pair><Pair label="Program">{c.program} · {c.service}</Pair></>;
  const showAttention=c.id==='demo-014' && tab==='Overview';
  const visit=<><div className="kicker"><CalendarDays size={15}/>Next visit</div><h2>{shortDate(c.visit,{weekday:'short',month:'short',day:'numeric'})}</h2><p>{c.time} · {c.visitType}</p></>;
  return <><header className="identity"><Face person={c} large/><div><h1>{c.name}</h1><p>{c.mrn} · DOB {shortDate(c.dob)} · {c.age} yrs</p></div><div className="header-buttons">{adminView?<a className="button" href={reviewUrl}>Open nurse preview</a>:<><DraftLink person={c}/><a className="button" href={chartUrl(c,'MAR')}><Pill size={16}/>Open MAR</a></>}</div></header>
  <div className={'alert '+(c.allergies.startsWith('No known')?'neutral':'')}><ShieldAlert size={16}/><strong>Allergies</strong><span>{c.allergies}</span><button onClick={()=>setDialog('Clinical profile')}>Full clinical profile <ChevronRight size={14}/></button></div>
  <nav className="record-tabs" aria-label="Record sections">{['Overview','Documents','Schedule','Care team'].map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>changeTab(t)}>{t}</button>)}</nav>
  <div className="columns"><div>{showAttention&&<NeedsAttention person={c} admin={adminView} onLastVisit={()=>setDialog('Home visit summary')} onSchedule={()=>changeTab('Schedule')}/>}
  {tab==='Documents'?<section className="sheet"><header className="card-title"><Files/><h2>Documents</h2></header>{adminView&&<>{replacementNotice&&<p className="replacement-notice" role="status">{replacementNotice}</p>}<AdminReviews plans={plans}/></>}<div className="tools"><label className="search"><Search size={16}/><input type="search" aria-label="Search documents" placeholder="Search documents" value={q} onChange={e=>setQ(e.target.value)}/></label><select aria-label="Document type" value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option>{docTypes.map(t=><option key={t}>{t}</option>)}</select></div>
  {docs.filter(([name,t])=>name.toLowerCase().includes(q.toLowerCase())&&(!type||t===type)).map(([name,t,date])=><button className="file-row" key={name} onClick={()=>setDialog(name)}><span className="file-icon"><FileText size={17}/></span><span><b>{name}</b><small>{t} · {date}</small></span><ChevronRight size={16}/></button>)}{!docs.some(([name,t])=>name.toLowerCase().includes(q.toLowerCase())&&(!type||t===type))&&<p className="empty">No matching documents.</p>}</section>:
  tab==='Schedule'?<section className="sheet inset"><h2>Schedule</h2><Pair label={shortDate(c.visit)+' · '+c.time}>{c.visitType} · Leah Chen, RN</Pair></section>:
  tab==='Care team'?<section className="sheet inset"><h2>Care team</h2><Pair label="Assigned nurse">Leah Chen, RN</Pair><Pair label="Attending physician">Sam Rivera, MD</Pair></section>:
  <section className="sheet"><header className="card-title"><ClipboardList/><h2>Record overview</h2></header><div className="facts"><Pair label="Program">{c.program}</Pair><Pair label="Service">{c.service}</Pair><Pair label="Primary diagnosis">{c.diagnosis}</Pair><Pair label="Location">{c.city}, Georgia</Pair></div>
  <div className="subhead"><h3>Recent documents</h3><button onClick={()=>changeTab('Documents')}>View all <ArrowRight size={14}/></button></div>{docs.slice(0,2).map(([name,t,date])=><button className="file-row" key={name} onClick={()=>setDialog(name)}><span className="file-icon"><FileText size={17}/></span><span><b>{name}</b><small>{t} · {date}</small></span><ChevronRight size={16}/></button>)}</section>}</div>
  <aside className="context">{adminView&&showAttention&&<section className="sheet inset"><h2>Nurse inbox previews</h2>
    {sampleNurses.map(n=><a key={n.id} className="detail-row" target="_blank" rel="noopener" href={recordUrl(c)+'?handoffInbox='+n.id} aria-label={'Open handoffs for '+n.name+' in a new tab'}>{n.name}<ArrowRight size={14}/></a>)}</section>}{plans.length>0&&!adminView&&<section className="sheet inset"><div className="kicker"><ClipboardList size={16}/>Healthcare plan reviews</div><h3>{pending?pending+' awaiting your review':'All plans reviewed'}</h3><a className="button" href={reviewUrl}>Open safety checklist <ArrowRight size={14}/></a><p><a href={adminDocumentsUrl}>View admin preview</a></p></section>}{!showAttention&&<section className="visit">{visit}</section>}<section className="sheet inset"><div className="kicker"><Stethoscope size={16}/>Assigned nurse</div><h3>Leah Chen, RN</h3><button className="plain" onClick={()=>changeTab('Care team')}>View care team <ArrowRight size={14}/></button></section></aside></div>
  {dialog&&<Dialog title={dialog} onClose={()=>setDialog('')}>{dialog==='Clinical profile'?profile:document?<><Pair label="Client">{c.name}</Pair><Pair label="Type">{document[1]}</Pair><Pair label="Document date">{document[2]}</Pair>{displayedPlan?<>{adminView&&<PlanHistory plan={displayedPlan}/>}<Pair label="Current version">{displayedPlan.revisionNumber}</Pair>{displayedPlan.revisionText&&<Pair label="Revision">{displayedPlan.revisionText}</Pair>}<Pair label="Goal">{displayedPlan.goal}</Pair><Pair label="Client preferences">{displayedPlan.preferences}</Pair><Pair label="Visit documentation">{displayedPlan.documentation}</Pair>{adminView?<PlanReplacement key={displayedPlan.version} plan={displayedPlan} onReplace={replaced}/>:<a className="button" href={reviewUrl}>Open nurse review <ArrowRight size={14}/></a>}</>:c.id==='demo-014'&&dialog==='Home visit summary'?<LastVisitDetails/>:<p>Metadata preview of a fictional document.</p>}</>:<><Pair label="Client">{c.name}</Pair><p>No medication orders in this sample record.</p></>}</Dialog>}</>;
}
function NurseInbox({person,nurse}) {
  const [dialog,setDialog]=useState('');
  return <><header className="identity"><Face person={person} large/><div><h1>{person.name}</h1>
    <p>Handoffs for {nurse.name}</p></div><div className="header-buttons"><a className="button" href={adminOverviewUrl}>Admin overview</a></div></header>
    <NeedsAttention person={person} nurseId={nurse.id} onLastVisit={()=>setDialog('Visit summary')} onSchedule={()=>setDialog('Schedule')}/>
    {dialog&&<Dialog title={dialog} onClose={()=>setDialog('')}>{dialog==='Visit summary'?<LastVisitDetails/>:
      <Pair label={shortDate(person.visit)+' · '+person.time}>{person.visitType} · Leah Chen, RN</Pair>}</Dialog>}</>;
}
function Chart({person:c,type}) {
  const [month,setMonth]=useState('2026-11');
  const label=type==='MAR'?'Medication administration record':'Treatment administration record';
  return <><header className="page-title"><div><h1>{label}</h1><p>{c.name} · {c.mrn}</p></div></header>
    <section className="sheet inset"><label className="chart-month">Chart month <input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
    <p>No {type==='MAR'?'medication':'treatment'} orders are on file for this fictional client.</p><a href={recordUrl(c)}>Return to client record →</a></section></>;
}
function App() {
  let screen;
  if(client)screen=inboxNurse?<NurseInbox person={client} nurse={inboxNurse}/>:chartType?<Chart person={client} type={chartType}/>:isNote?<ProgressNote client={client}/>:<ClientRecord person={client}/>;
  else if(isNote||requestedId)screen=<section className="sheet inset"><h1>Choose a sample client</h1><p><a href={directory}>Open the client directory</a></p></section>;
  else if(isHome)screen=<Dashboard/>;
  else screen=<Roster list={isDrafts?drafts:clients} title={isDrafts?'In-progress notes':'Clients'}/>;
  return <Shell>{screen}</Shell>;
}
window.addEventListener('pageshow', event=>{if(event.persisted)location.reload()});
createRoot(document.getElementById('root')).render(<App/>);
