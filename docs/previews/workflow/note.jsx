import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, ChevronDown, FilePenLine, Save } from 'lucide-react';
import FormPageOne from '@/app/(marketing)/progress-note/components/FormPageOne';
import FormPageTwo from '@/app/(marketing)/progress-note/components/FormPageTwo';
import FormPageThree from '@/app/(marketing)/progress-note/components/FormPageThree';
import FormPageFour from '@/app/(marketing)/progress-note/components/FormPageFour';
import FormPageFive from '@/app/(marketing)/progress-note/components/FormPageFive';
import FormPageSix from '@/app/(marketing)/progress-note/components/FormPageSix';
import FormPageSeven from '@/app/(marketing)/progress-note/components/FormPageSeven';
import { radioState, setRadio } from '@/app/(marketing)/progress-note/components/DeselectableRadio';
import { getNoteDocRequirements } from '@/lib/programDocRequirements';
import { reviewClientId } from './healthcare-plans';
import { draftKey, readDraft, recordUrl, sampleDate, shortDate } from './roster';

const sections = ['Client & Shift','Status & Vitals','Observations & Systems','Personal Care & Nutrition','Meds & Interventions','Education & Notifications','Summary & Signature'];
export default function ProgressNote({client:c}) {
  const [initial] = useState(()=>readDraft(c));
  const reviewRequested = c.id===reviewClientId && new URLSearchParams(location.search).get('review')==='hcp';
  const [step,setStep] = useState(reviewRequested?2:initial?.step || 0);
  function revealReviews() {
    const panel=document.getElementById('hcpPanel');
    panel?.focus({preventScroll:true});
    panel?.scrollIntoView({block:'start'});
  }
  useEffect(()=>{if(reviewRequested)revealReviews()},[reviewRequested]);
  const [expanded,setExpanded] = useState(false);
  const [status,setStatus] = useState(initial?'Draft saved in this tab':'New sample draft');
  const formRef=useRef(null), saveTimer=useRef(), stepRef=useRef(step);
  stepRef.current=step;
  const {register,watch,control,setValue,getValues} = useForm({defaultValues:{
    q6_dateofService:sampleDate, ...initial?.values,
    patientId:c.id, q3_clientName:c.name,q4_dateofBirth:c.dob,q5_ageYears:c.age,
    q10_primaryDiagnosis:c.diagnosis,q200_addr_line1:c.street,q200_city:c.city,q200_state:c.state,q200_postal:c.zip,
    q11_nurseName:'Leah Chen',q12_credential:'RN',q1_formRev:'2',
  }});
  const savedChecks=useRef(new Set(initial?.checks||[]));
  const checkId=input=>JSON.stringify([input.name,input.value]);
  useLayoutEffect(()=>{
    const form=formRef.current;
    const search=form.querySelector('#q3_clientNameSearch');
    search.readOnly=true;
    for(const [name,value] of Object.entries(initial?.radios || {}))setRadio(name,value);
    function restoreChecks() {
      form.querySelectorAll('input[type=checkbox][name]').forEach(input=>{
        if(input.disabled){savedChecks.current.delete(checkId(input));return}
        if(savedChecks.current.has(checkId(input)))input.checked=true;
      });
    }
    restoreChecks();
    const observer=new MutationObserver(restoreChecks);
    observer.observe(form,{childList:true,subtree:true});
    return ()=>observer.disconnect();
  },[initial]);
  function save() {
    clearTimeout(saveTimer.current);saveTimer.current=undefined;
    const values=getValues();
    try {
      sessionStorage.setItem(draftKey(c),JSON.stringify({step:stepRef.current,values,radios:{...radioState},checks:[...savedChecks.current]}));
      setStatus('Draft saved in this tab');
      return true;
    } catch {setStatus('Could not save in this tab');return false}
  }
  function changed(e) {
    const el=e.target;
    if(el.type==='checkbox' && el.name) {
      if(el.checked)savedChecks.current.add(checkId(el));else savedChecks.current.delete(checkId(el));
    }
    setStatus('Saving sample draft…');
    clearTimeout(saveTimer.current);saveTimer.current=setTimeout(save,230);
  }
  useEffect(()=>{
    const flush=()=>{if(saveTimer.current)save()};
    window.addEventListener('pagehide',flush);
    return ()=>{window.removeEventListener('pagehide',flush);clearTimeout(saveTimer.current)};
  },[]);
  function go(i) {stepRef.current=i;setStep(i);save();window.scrollTo(0,0)}
  function exit() {if(save())location.assign(recordUrl(c))}
  const props={register,watch,control,setValue,formRef,credential:'RN',errors:{}};
  const page=[<FormPageOne {...props} patients={[c]} initialClientName={c.name} lockIdentity/>,<FormPageTwo {...props} ageStr={c.age} dob={c.dob} onGoToMedChanges={()=>go(4)}/>,<FormPageThree {...props}/>,<FormPageFour {...props}/>,<FormPageFive {...props}/>,<FormPageSix {...props} docReqs={getNoteDocRequirements(c.program.toLowerCase().replace('/','-'))}/>,<FormPageSeven {...props} initialSignature={initial?.values?.q61_signature}/>];
  return <><header className="page-title note-heading"><div><h1>Progress note</h1><p><strong>{c.name}</strong> · {c.mrn} · DOB {shortDate(c.dob)}</p></div><div className="header-buttons"><span className="save-state" role="status">{status}</span><button className="button" onClick={exit}><Save size={15}/>Save &amp; exit</button></div></header>
  {c.id===reviewClientId&&<div className="hcp-jump"><ClipboardCheck size={17}/><strong>Healthcare plans</strong><span>Review in the Safety Checklist</span><button type="button" className="plain" onClick={()=>{go(2);requestAnimationFrame(revealReviews)}}>Go to reviews <ArrowRight size={14}/></button></div>}
  <div className="note-layout"><aside className="sheet stepnav"><h3>Note sections</h3>{sections.map((s,i)=><button key={s} aria-current={step===i?'step':undefined} onClick={()=>go(i)}><span>{i+1}</span>{s}</button>)}</aside>
  <div className="note-main"><div className="sheet note-sheet"><div className="step-header"><div className="kicker"><FilePenLine size={14}/>Section {step+1} of 7</div><h2>{sections[step]}</h2>
  <select className="mobile-step" aria-label="Note section" value={step} onChange={e=>go(Number(e.target.value))}>{sections.map((s,i)=><option value={i} key={s}>{i+1}. {s}</option>)}</select></div>
  {step===0&&<button className="prefill" onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}><span><Check size={16}/>Client details prefilled <b>{c.name}</b></span><ChevronDown size={15}/></button>}
  <form className="note-form" ref={formRef} onSubmit={e=>e.preventDefault()} onChange={changed} onInput={changed} onPointerUp={e=>{if(e.target.tagName==='CANVAS')changed(e)}}>
  {page.map((p,i)=><div key={i} hidden={step!==i} className={i===0&&!expanded?'compact-first':''}>{p}</div>)}</form>
  <footer className="note-footer"><button className="button" disabled={step===0} onClick={()=>go(step-1)}><ArrowLeft size={16}/>Previous</button>{step===6?<button className="button primary" onClick={exit}>Save preview draft <Check size={16}/></button>:<button className="button primary" onClick={()=>go(step+1)}>Next <ArrowRight size={16}/></button>}</footer></div></div></div></>;
}
