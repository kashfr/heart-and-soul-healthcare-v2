import { computeAgeString } from '@/lib/age';
export const sampleDate = '2026-11-26';
const rows = [
  ['014','Evelyn Morgan','1964-03-14','EDWP','Decatur','Osteoarthritis and hypertension','Penicillin · Latex','2026-11-27','10:00 AM','Supervisory visit','Skilled nursing'],
  ['002','Alex Ellis','1987-07-22','NOW/COMP','Atlanta','Cerebral palsy','Latex','2026-11-27','1:00 PM','Home visit','Personal support'],
  ['031','Jamie Brooks','2016-09-05','GAPP','Smyrna','Developmental delay','Not documented','2026-11-28','8:30 AM','Nursing visit','Skilled nursing'],
  ['008','Robin Hayes','1951-12-18','EDWP','Decatur','Osteoarthritis','No known allergies documented','2026-11-28','11:00 AM','Home visit','Personal support'],
  ['023','Casey Bennett','1979-05-20','ICWP','Marietta','Spinal cord injury','Adhesive tape','2026-11-30','9:00 AM','Nursing visit','Skilled nursing'],
  ['045','Drew Wallace','1995-08-09','NOW/COMP','Atlanta','Developmental disability','No known allergies documented','2026-11-30','2:30 PM','Home visit','Personal support'],
];
export const clients = rows.map(([number,name,dob,program,city,diagnosis,allergies,visit,time,visitType,service]) => ({
  id:'demo-'+number, mrn:'DEMO-'+number, name,dob,program,city,diagnosis,allergies,visit,time,visitType,service,
  street:number+' Example Lane',state:'GA',zip:'30000',age:computeAgeString(dob,sampleDate),
}));
export const shortDate = (iso, options={month:'short',day:'numeric',year:'numeric'}) =>
  new Date(iso+'T12:00:00').toLocaleDateString('en-US',options);
export const recordUrl = c => '/admin/clients/'+c.id;
export const noteUrl = c => '/progress-note?patient='+c.id;
export const draftKey = c => 'hshc-design-review-v1/'+c.id;
export function readDraft(c) {
  try { return JSON.parse(sessionStorage.getItem(draftKey(c))) || null; } catch { return null; }
}
