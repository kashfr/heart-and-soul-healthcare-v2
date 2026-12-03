'use client';

import { PortalLoadingPanel } from '@/components/PortalLoadingPanel';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { ViewAsTarget } from '@/components/ImpersonationProvider';
import { getPatient, type Patient } from '@/lib/patients';
import { getUserProfile } from '@/lib/auth';
import FormPageOne from './components/FormPageOne';
import { rosterNoteFields } from './rosterNoteFields';
import type { FormValues } from './types';
import styles from './page.module.css';

export default function NurseNotePreview({ patientId, nurse }: { patientId: string; nurse: ViewAsTarget }) {
  const [patient, setPatient] = useState<Patient | null>();
  useEffect(() => {
    let current = true;
    Promise.all([getPatient(patientId), getUserProfile(nurse.uid)]).then(([record, profile]) => {
      if (current) setPatient(profile?.role === 'nurse' && profile.active !== false &&
        record?.assignedNurseIds?.includes(nurse.uid) ? record : null);
    }).catch(() => { if (current) setPatient(null); });
    return () => { current = false; };
  }, [patientId, nurse.uid]);
  return <div className={`${styles.container} ${styles.wrap}`}>
    <Link href={`/admin/clients/${encodeURIComponent(patientId)}`}>← Back to client dashboard</Link>
    <h1>New Progress Note</h1>
    <p>Read-only preview · {nurse.displayName} · Client &amp; Shift</p>
    {patient === undefined ? <PortalLoadingPanel label="Loading client…" compact /> : patient ?
      <ClientAndShift patient={patient} nurse={nurse} /> : <p role="alert">This client is unavailable for this nurse.</p>}
  </div>;
}

function ClientAndShift({ patient, nurse }: { patient: Patient; nurse: ViewAsTarget }) {
  const ref = useRef<HTMLFormElement>(null);
  const { register, watch, setValue, control } = useForm<FormValues>({ defaultValues: {
    ...rosterNoteFields(patient), q11_nurseName: nurse.displayName, q12_credential: nurse.credential || '',
  } });
  return <form ref={ref} className={styles.form} onSubmit={e => e.preventDefault()}>
    <fieldset disabled style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
      <FormPageOne formRef={ref as React.RefObject<HTMLFormElement>} register={register} watch={watch}
        setValue={setValue} control={control} initialClientName={patient.name} patients={[patient]} lockIdentity />
    </fieldset>
  </form>;
}
