// Fictional documents and receipts for Evelyn's nurse preview.
export const reviewClientId = 'demo-014';
const plans = [
  {
    documentId: 'mobility', title: 'Mobility and transfer support', date: '2026-11-26',
    goal: 'Evelyn wants to move between her living room and dining area comfortably during visits.',
    preferences: 'Evelyn prefers to choose her usual route and tell the visiting nurse when she would like help.',
    documentation: 'Record the activities Evelyn chose, the support she requested, and any change she wants the team to follow up.',
  },
  {
    documentId: 'skin', title: 'Skin comfort and observation', date: '2026-11-26',
    goal: 'Give Evelyn a consistent opportunity to discuss skin comfort during personal care.',
    preferences: 'Evelyn prefers privacy and an explanation before observations are made. She would like the nurse to ask which concerns she wants documented.',
    documentation: 'Document Evelyn’s own description and any observations or follow-up communication from the visit.',
  },
  {
    documentId: 'visit-routine', title: 'Daily routine and care preferences', date: '2026-11-26',
    goal: 'Organize home visits around the daily activities that matter most to Evelyn.',
    preferences: 'At the start of a visit Evelyn likes to review the schedule, choose the order of tasks, and allow time for questions.',
    documentation: 'Include her choices and any requested changes in the shift note and handoff.',
  },
  {
    documentId: 'falls', title: 'Fall prevention plan', date: '2026-11-23',
    goal: 'Support Evelyn’s participation in her home routine and record any concerns she identifies about her surroundings.',
    preferences: 'Evelyn wants walkways kept clear and her belongings returned to the places she chooses.',
    documentation: 'Document any concerns Evelyn raises and who was informed during the visit.',
    previousReceipt: '2026-11-24T15:20:00.000Z',
  },
];
export const sampleNurses = [
  {id:'leah', name:'Leah Chen, RN', activePreview:true},
  {id:'jordan', name:'Jordan Price, LPN', reviewed:{mobility:'2026-11-27T13:00:00Z', falls:'2026-11-25T19:10:00Z'}},
  {id:'morgan', name:'Morgan Bell, RN', reviewed:{mobility:'2026-11-27T15:00:00Z', skin:'2026-11-27T15:01:00Z', 'visit-routine':'2026-11-27T15:02:00Z', falls:'2026-11-25T14:30:00Z'}}
];
export function nurseReviewStamp(plan,nurse) {
  if (nurse.activePreview) return receiptFor(plan).reviewedAt;
  return plan.version==='file-v1' ? nurse.reviewed[plan.documentId] || '' : '';
}
function versionReviews(plan) {
  return sampleNurses.map(nurse=>({name:nurse.name, reviewedAt:nurseReviewStamp(plan,nurse)}));
}
function versionEntry(plan) {
  return {
    version:plan.version, revisionNumber:plan.revisionNumber,
    publishedAt:plan.publishedAt || '', reviews:versionReviews(plan),
  };
}
export function planReviewHistory(plan) {
  const prior=[...(plan.history || [])];
  // Older previews kept keyed receipts but only the latest file metadata.
  if (plan.revisionNumber>1 && !prior.some(row=>row.version==='file-v1')) {
    prior.unshift(versionEntry({...plan, version:'file-v1',revisionNumber:1,publishedAt:''}));
  }
  const known=new Set([...prior.map(row=>row.version),plan.version]);
  if (plan.revisionNumber>prior.length+1) {
    const prefix=receiptKey({...plan,version:''});
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const version=key.slice(prefix.length);
      if (known.has(version)) continue;
      prior.push(versionEntry({...plan,version,revisionNumber:null,publishedAt:''}));
    }
  }
  return [versionEntry(plan),...prior.sort((a,b)=>(b.revisionNumber||0)-(a.revisionNumber||0))];
}
export function healthcarePlansFor(id) {
  if (id !== reviewClientId) return [];
  return plans.map(p => {
    const revision=JSON.parse(localStorage.getItem(revisionKey(p)) || 'null');
    return {...p, docDate:p.date, version:'file-v1', revisionNumber:1, ...revision};
  });
}
function revisionKey(plan) {
  return 'hshc-preview-hcp/'+reviewClientId+'/file/'+plan.documentId;
}
function requireCurrent(plan) {
  const current=healthcarePlansFor(reviewClientId).find(p=>p.documentId===plan.documentId);
  if (!current || current.version!==plan.version) throw new Error('This plan was replaced. Open the current version and try again.');
}
export function replaceSamplePlan(plan, revisionText) {
  requireCurrent(plan);
  if (!revisionText.trim()) throw new Error('Enter a revision for the sample plan.');
  const replacement={
    revisionNumber:plan.revisionNumber+1,
    version:crypto.randomUUID(),
    revisionText:revisionText.trim(),
    publishedAt:new Date().toISOString(),
    history:planReviewHistory(plan),
  };
  localStorage.setItem(revisionKey(plan),JSON.stringify(replacement));
  return replacement;
}
export const reviewUrl = '/progress-note?patient='+reviewClientId+'&review=hcp#hcpPanel';
export const adminDocumentsUrl = '/admin/clients/'+reviewClientId+'?tab=Documents&view=admin';
function receiptKey(plan) {
  return ['hshc-preview-hcp', reviewClientId, 'leah-chen-rn', plan.documentId, plan.version].join('/');
}
export function receiptFor(plan) {
  const key=receiptKey(plan);
  const legacy=sessionStorage.getItem(key);
  const stored=localStorage.getItem(key) ?? legacy;
  if (legacy) {
    if (!localStorage.getItem(key)) localStorage.setItem(key,legacy);
    sessionStorage.removeItem(key);
  }
  return stored ? JSON.parse(stored) : initialReceipt(plan);
}
function initialReceipt(plan) {
  const initial=plan.version==='file-v1' ? plan.previousReceipt || '' : '';
  return {openedAt:initial, reviewedAt:initial};
}
export function recordAction(plan,action) {
  requireCurrent(plan);
  const current = receiptFor(plan);
  if (action === 'reviewedAt' && !current.openedAt) throw new Error('Open this plan before acknowledging it.');
  if (!current[action]) {
    current[action] = new Date().toISOString();
    localStorage.setItem(receiptKey(plan), JSON.stringify(current));
  }
}
export function restartSampleReviews() {
  for (const plan of healthcarePlansFor(reviewClientId)) {
    sessionStorage.removeItem(receiptKey(plan));
    localStorage.setItem(receiptKey(plan),JSON.stringify(initialReceipt(plan)));
  }
}
