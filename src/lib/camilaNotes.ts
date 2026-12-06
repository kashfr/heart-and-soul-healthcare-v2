// The six HTML attachments verified in Epic's public test patient record.
// Postman request names are editable. Use the Binary IDs to identify the notes.
export const CAMILA_ID = 'erXuFYUfucBZaryVksYEcMg3';
export const EPIC_BASE = 'https://fhir.epic.com/interconnect-fhir-oauth';
export const FHIR_BASE = EPIC_BASE + '/api/FHIR/R4';
export const EPIC_NOTES_PATH = '/admin/epic-notes';

export interface CamilaNote {
  id: string;
  title: string;
  text: string;
}

export const sampleNotes: CamilaNote[] = [
  {
    id: 'en2Xbos7HBZY8mb4SMpe5XQ3', title: 'CAR-T medical necessity letter',
    text: `LETTER OF MEDICAL NECESSITY

To: Northwind Health Plan, Utilization Management
Re: Camila Lopez, diffuse large B-cell lymphoma, relapsed after two lines

Axicabtagene ciloleucel is medically necessary for this patient: the disease relapsed after R-CHOP and salvage chemotherapy, and CAR-T therapy is the standard of care for second-line relapsed DLBCL.

Priya Raman, MD`,
  },
  {
    id: 'eHdaukweCtd3-X5ZxaOfbgw3', title: 'CAR-T consent form',
    text: `PATIENT CONSENT FOR TREATMENT

I, Camila Lopez, consent to CAR-T cell therapy (axicabtagene ciloleucel) and to the apheresis, conditioning chemotherapy and infusion it requires. The risks, including cytokine release syndrome and neurotoxicity, have been explained to me, and my questions were answered.

Patient signature: ____________________   Date: 2026-10-27`,
  },
  {
    id: 'elOgUyaJZeF.RQbDxjcj7yA3', title: 'CAR-T progress note',
    text: 'Progress note\n\nCamila Lopez seen in clinic. Tolerating bridging therapy. Plan: apheresis next week.',
  },
  { id: 'e.D0tjSj7lJNrXveaapWl1Q3', title: 'Clinical note', text: 'Clinical Note' },
  { id: 'eSB35Ob4q4dOeNmAAh8MYqQ3', title: 'PrimaryPlus test note', text: 'Sandbox test note from PrimaryPlus. Please ignore.' },
  {
    id: 'eXGCC0U1rMIkqT43GlAEfsA3', title: 'Encounter note',
    text: `Subjective
Patient ID: Camila Maria Lopez is a 35 y.o. female.

Chief Complaint:
No chief complaint on file.

HPI
The following portions of the patient's history were reviewed in this encounter and updated as appropriate: Vaccine administration

Review of Systems
Objective
Physical Exam
Assessment/Plan
There are no diagnoses linked to this encounter.`,
  },
];
