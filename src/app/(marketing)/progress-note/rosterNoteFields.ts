import type { Patient } from '@/lib/patients';
import { computeAgeString } from '@/lib/age';

export function rosterNoteFields(patient: Patient, serviceDate?: string) {
  return {
    patientId: patient.id || '',
    q3_clientName: patient.name,
    q4_dateofBirth: patient.dob,
    q5_ageYears: computeAgeString(patient.dob, serviceDate),
    q10_primaryDiagnosis: patient.diagnosis || '',
    q200_addr_line1: patient.street || '',
    q200_city: patient.city || '',
    q200_state: patient.state || '',
    q200_postal: patient.zip || '',
  };
}
