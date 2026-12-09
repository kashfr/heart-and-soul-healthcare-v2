/**
 * Service Plan: the agency's "Service Plan" form, written and signed by a
 * supervisor for each client and revised as the client's needs change. Every
 * submission is a new, signed, immutable plan; the newest one is the current
 * plan. Pure module: types, validation, prefill helpers. Shared by the form,
 * the API route, the PDF and the tests.
 *
 * Form revisions (`formRev`): 1 is the two-page form of 09/2026. 2 (12/2026)
 * follows the paper form in the policy manual: a weekly time in / time out
 * grid, time staff remain in the home, cognitive and emotional status, the
 * task list as signed, measurable goals with target dates, physician orders,
 * and a required Plan Development section. A plan keeps the revision it was
 * signed under; a rev 1 plan has the rev 2 fields blank.
 */

export const SERVICE_PLAN_FORM_REV = 2;

export const SERVICE_TYPES = [
  { key: 'companion-sitter', label: 'Companion/Sitter' },
  { key: 'personal-care-assistant', label: 'Personal Care Assistant' },
  { key: 'nursing', label: 'Nursing' },
] as const;
export type ServiceTypeKey = (typeof SERVICE_TYPES)[number]['key'];

export const SPECIAL_DIETS = [
  { key: 'low-salt', label: 'Low salt' },
  { key: 'low-fat', label: 'Low fat' },
  { key: 'low-cholesterol', label: 'Low cholesterol' },
] as const;
export type SpecialDietKey = (typeof SPECIAL_DIETS)[number]['key'];

export type YesNo = 'yes' | 'no';

/** Who the plan was developed with (111-8-65-.11(1): the client, the
 *  responsible party, and for nursing services the personal physician). */
export const DEVELOPED_WITH = [
  { key: 'client', label: 'Client' },
  { key: 'responsible-party', label: 'Responsible party / caregiver' },
  { key: 'physician', label: 'Personal physician' },
] as const;
export type DevelopedWithKey = (typeof DEVELOPED_WITH)[number]['key'];

export interface ServicePlanGoal {
  goal: string;
  objective: string;
  /** YYYY-MM-DD. Rev 2: required for nursing services (skilled-care goals are
   *  time referenced). */
  targetDate?: string;
}

export const PLAN_DAYS = [
  { key: 'sun', label: 'Sun', name: 'Sunday' },
  { key: 'mon', label: 'Mon', name: 'Monday' },
  { key: 'tue', label: 'Tue', name: 'Tuesday' },
  { key: 'wed', label: 'Wed', name: 'Wednesday' },
  { key: 'thu', label: 'Thu', name: 'Thursday' },
  { key: 'fri', label: 'Fri', name: 'Friday' },
  { key: 'sat', label: 'Sat', name: 'Saturday' },
] as const;
export type PlanDayKey = (typeof PLAN_DAYS)[number]['key'];

/** Time in and time out for one day, 24-hour "HH:MM" ('' when not scheduled).
 *  A time out at or before the time in means the shift ends the next day. */
export interface PlanDayTimes {
  in: string;
  out: string;
}
export type PlanSchedule = Record<PlanDayKey, PlanDayTimes>;

export const emptySchedule = (): PlanSchedule =>
  Object.fromEntries(PLAN_DAYS.map((d) => [d.key, { in: '', out: '' }])) as PlanSchedule;

/** How the plan was developed with the client or responsible party. */
export const PLAN_METHODS = [
  { key: 'in-person', label: 'In person' },
  { key: 'telephone', label: 'Telephone' },
  { key: 'video', label: 'Video' },
] as const;
export type PlanMethodKey = (typeof PLAN_METHODS)[number]['key'];

/** One task on the client's approved task list, as it stood when the plan was
 *  signed. The live list (the tasks staff chart on each progress note) keeps
 *  changing; the plan keeps what the supervisor signed. */
export interface PlanTask {
  name: string;
  frequency: string;
  instructions: string;
}
export const SERVICE_PLAN_MAX_TASKS = 80;

/** What the form submits. Name and date of birth are NOT here: the server
 *  snapshots them from the client record, so a plan can never be filed under
 *  a name that was typed over. */
export interface ServicePlanInput {
  /** Form revision the plan was written on (see the file comment). */
  formRev: number;
  patientId: string;
  address: string;
  diagnosis: string;
  functionalLimitations: string;
  serviceTypes: ServiceTypeKey[];
  nutritionalNeeds: string;
  allergies: string;
  expectedTimesFrequency: string;
  expectedDuration: string;
  descriptionOfServices: string;
  regularDiet: YesNo | '';
  specialDiets: SpecialDietKey[];
  specialDietOther: string;
  specialTreatments: string;
  specialEquipment: string;
  behaviors: string;
  tubBath: YesNo | '';
  bedBath: YesNo | '';
  lotionToBack: YesNo | '';
  goals: ServicePlanGoal[];
  medications: string;
  dischargePlans: string;
  supervisorName: string;
  supervisorCredentials: string;
  /** PNG data URL from the signature pad. */
  signature: string;
  /** Optional. GAPP section 916 asks for the caregiver's signature on the
   *  nursing care plan; other programs may leave it blank. */
  caregiverName: string;
  caregiverRelationship: string;
  caregiverSignature: string;
  /** The client's payer program ('gapp', 'now-comp'...), copied from the
   *  client record by the server at signing. '' on plans signed before 12/2026. */
  program: string;
  /** GAPP: who signed with the RN. A foster child's legal representative is a
   *  DFCS county supervisor or designee (GAPP manual 603.3.3). */
  caregiverSignerType: CaregiverSignerKey | '';
  /** GAPP: the individualized teaching plan (Caregiver Skills Checklist) in use. */
  teachingPlan: string;
  /** GAPP: progress on the goals since the last plan. Required on a revision. */
  goalProgress: string;
  /** GAPP approval period this plan belongs to, YYYY-MM-DD. Optional: the first
   *  plan is written before the period is approved. */
  gappPeriodStart: string;
  gappPeriodEnd: string;
  /** Optional: who took part in writing the plan, and their names. */
  developedWith: DevelopedWithKey[];
  /** Rev 2: the participants' names and relationship to the client. */
  developedWithNotes: string;
  /** The plan this one revises, when it was started from an earlier plan. */
  revisesPlanId: string;

  // ---- Rev 2 ----
  responsiblePartyName: string;
  responsiblePartyRelationship: string;
  cognitiveStatus: string;
  /** YYYY-MM-DD */
  startOfServiceDate: string;
  schedule: PlanSchedule;
  /** Optional: anything the grid cannot say (split shifts, school days). */
  scheduleNotes: string;
  /** How long staff remain in the home at each visit. */
  visitLength: string;
  shower: YesNo | '';
  /** The approved task list as signed. */
  tasks: PlanTask[];
  /** Nursing services: the physician and the date of the orders on file. */
  physicianName: string;
  physicianOrdersDate: string;
  /** Plan Development: when and how the plan was developed with the client or
   *  responsible party, and that their rights were explained. */
  developedDate: string;
  developedMethod: PlanMethodKey | '';
  rightsExplained: boolean;
  participationDeclined: boolean;
  declinedReason: string;
  clientPreferences: string;
}

/** A filed plan, as the API returns it (timestamps as ISO strings). */
export const CAREGIVER_SIGNERS = [
  { key: 'caregiver', label: 'Parent, guardian, or family caregiver', line: 'Caregiver' },
  { key: 'dfcs', label: 'DFCS representative (child in foster care)', line: 'DFCS Representative' },
] as const;
export type CaregiverSignerKey = (typeof CAREGIVER_SIGNERS)[number]['key'];

/** "Caregiver" or "DFCS Representative": the label on the second signature line. */
export const caregiverSignerLine = (p: Pick<ServicePlanInput, 'caregiverSignerType'>): string =>
  CAREGIVER_SIGNERS.find((c) => c.key === p.caregiverSignerType)?.line || 'Caregiver';

/** GAPP plans on the current form carry the Nursing Care Plan (GAPP manual 916). */
export const isGappPlan = (p: Pick<ServicePlanInput, 'program' | 'formRev'>): boolean => p.program === 'gapp' && (p.formRev ?? 1) >= 2;

export const NURSING_CARE_PLAN_DOC_CATEGORY = 'Nursing Care Plan (GAPP)';

export interface ServicePlanRecord extends ServicePlanInput {
  id: string;
  clientName: string;
  /** YYYY-MM-DD */
  dob: string;
  /** YYYY-MM-DD, agency time, set by the server when the plan is signed. */
  signedDate: string;
  createdAt: string | null;
  createdBy: string;
  createdByName: string;
  /** Who drafted the plan when it was not the signing supervisor; '' otherwise. */
  draftedByName?: string;
  /** The PDF filed under the client's Documents, when filing succeeded. */
  documentId: string;
  /** "Reviewed, no changes" attestations on this plan, oldest first. */
  reviews: ServicePlanReview[];
}

/**
 * A supervisor's attestation that the plan was reviewed and still reflects
 * the client's needs. Restarts the 62-day clock without writing a new plan.
 */
export interface ServicePlanReview {
  id: string;
  planId: string;
  patientId: string;
  /** YYYY-MM-DD, agency time, set by the server. */
  reviewedDate: string;
  reviewerUid: string;
  reviewerName: string;
  reviewerCredentials: string;
  signature: string;
  note: string;
  /** Differences from the current record the reviewer confirmed do not change
   *  the plan, as shown to them at review time. */
  differencesAcknowledged: string[];
  documentId: string;
  createdAt: string | null;
}

export interface ServicePlanReviewInput {
  reviewerName: string;
  reviewerCredentials: string;
  signature: string;
  note: string;
  differencesAcknowledged: string[];
  /** The reviewer ticked "still reflects the client's needs". */
  attested: boolean;
}

export const EMPTY_REVIEW_INPUT: ServicePlanReviewInput = {
  reviewerName: '',
  reviewerCredentials: '',
  signature: '',
  note: '',
  differencesAcknowledged: [],
  attested: false,
};

export type ReviewErrorKey = 'attested' | 'note' | 'reviewerName' | 'reviewerCredentials' | 'signature';
export const REVIEW_ERROR_ORDER: readonly ReviewErrorKey[] = ['attested', 'note', 'reviewerName', 'reviewerCredentials', 'signature'];
export const REVIEW_FIELD_LABEL: Record<ReviewErrorKey, string> = {
  attested: 'Review statement',
  note: 'Note',
  reviewerName: 'Reviewer printed name',
  reviewerCredentials: 'Reviewer credentials',
  signature: 'Reviewer signature',
};

/** When the record differs from the plan, the reviewer must say why the plan
 *  still stands, in at least a sentence. */
export function validateReview(r: ServicePlanReviewInput): Partial<Record<ReviewErrorKey, string>> {
  const e: Partial<Record<ReviewErrorKey, string>> = {};
  if (!r.attested) e.attested = 'Confirm the plan still reflects the client\'s needs, or revise the plan instead.';
  if (r.differencesAcknowledged.length > 0 && r.note.trim().length < 15) e.note = 'Explain why the differences listed above do not change the plan, or revise the plan instead.';
  if (!r.reviewerName.trim()) e.reviewerName = "Enter the reviewer's printed name.";
  if (!r.reviewerCredentials.trim()) e.reviewerCredentials = "Enter the reviewer's credentials (for example RN).";
  if (!r.signature) e.signature = 'Sign the review.';
  return e;
}

export function sanitizeReviewInput(raw: unknown): ServicePlanReviewInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    reviewerName: String(r.reviewerName ?? '').slice(0, 200),
    reviewerCredentials: String(r.reviewerCredentials ?? '').slice(0, 60),
    signature: String(r.signature ?? ''),
    note: String(r.note ?? '').slice(0, 2000),
    differencesAcknowledged: (Array.isArray(r.differencesAcknowledged) ? r.differencesAcknowledged : []).slice(0, 50).map((x) => String(x).slice(0, 400)),
    attested: r.attested === true,
  };
}

export const EMPTY_SERVICE_PLAN_INPUT: ServicePlanInput = {
  formRev: SERVICE_PLAN_FORM_REV,
  patientId: '',
  address: '',
  diagnosis: '',
  functionalLimitations: '',
  serviceTypes: [],
  nutritionalNeeds: '',
  allergies: '',
  expectedTimesFrequency: '',
  expectedDuration: '',
  descriptionOfServices: '',
  regularDiet: '',
  specialDiets: [],
  specialDietOther: '',
  specialTreatments: '',
  specialEquipment: '',
  behaviors: '',
  tubBath: '',
  bedBath: '',
  lotionToBack: '',
  goals: [{ goal: '', objective: '' }],
  medications: '',
  dischargePlans: '',
  supervisorName: '',
  supervisorCredentials: '',
  signature: '',
  caregiverName: '',
  caregiverRelationship: '',
  caregiverSignature: '',
  program: '',
  caregiverSignerType: '',
  teachingPlan: '',
  goalProgress: '',
  gappPeriodStart: '',
  gappPeriodEnd: '',
  developedWith: [],
  developedWithNotes: '',
  revisesPlanId: '',
  responsiblePartyName: '',
  responsiblePartyRelationship: '',
  cognitiveStatus: '',
  startOfServiceDate: '',
  schedule: emptySchedule(),
  scheduleNotes: '',
  visitLength: '',
  shower: '',
  tasks: [],
  physicianName: '',
  physicianOrdersDate: '',
  developedDate: '',
  developedMethod: '',
  rightsExplained: false,
  participationDeclined: false,
  declinedReason: '',
  clientPreferences: '',
};

export const SERVICE_PLAN_TEXT_MAX = 4000;
export const SERVICE_PLAN_SHORT_MAX = 300;
export const SERVICE_PLAN_MAX_GOALS = 30;

export type ServicePlanErrorKey =
  | 'patientId'
  | 'address'
  | 'diagnosis'
  | 'functionalLimitations'
  | 'cognitiveStatus'
  | 'serviceTypes'
  | 'nutritionalNeeds'
  | 'allergies'
  | 'startOfServiceDate'
  | 'expectedTimesFrequency'
  | 'schedule'
  | 'visitLength'
  | 'expectedDuration'
  | 'descriptionOfServices'
  | 'regularDiet'
  | 'tubBath'
  | 'bedBath'
  | 'shower'
  | 'lotionToBack'
  | 'physicianName'
  | 'physicianOrdersDate'
  | 'goals'
  | 'medications'
  | 'dischargePlans'
  | 'developedWith'
  | 'developedWithNotes'
  | 'developedDate'
  | 'developedMethod'
  | 'rightsExplained'
  | 'declinedReason'
  | 'supervisorName'
  | 'supervisorCredentials'
  | 'signature'
  | 'caregiverSignerType'
  | 'caregiverName'
  | 'caregiverRelationship'
  | 'caregiverSignature'
  | 'teachingPlan'
  | 'goalProgress'
  | 'gappPeriodEnd';

export type ServicePlanFieldErrors = Partial<Record<ServicePlanErrorKey, string>>;

/** Display order on the form: the escort goes to the first of these with an error. */
export const SERVICE_PLAN_ERROR_ORDER: readonly ServicePlanErrorKey[] = [
  'patientId',
  'address',
  'diagnosis',
  'functionalLimitations',
  'cognitiveStatus',
  'serviceTypes',
  'nutritionalNeeds',
  'allergies',
  'startOfServiceDate',
  'expectedTimesFrequency',
  'schedule',
  'visitLength',
  'expectedDuration',
  'descriptionOfServices',
  'regularDiet',
  'tubBath',
  'bedBath',
  'shower',
  'lotionToBack',
  'physicianName',
  'physicianOrdersDate',
  'goals',
  'medications',
  'dischargePlans',
  'developedWith',
  'developedWithNotes',
  'developedDate',
  'developedMethod',
  'rightsExplained',
  'declinedReason',
  'supervisorName',
  'supervisorCredentials',
  'signature',
  'gappPeriodEnd',
  'teachingPlan',
  'goalProgress',
  'caregiverSignerType',
  'caregiverName',
  'caregiverRelationship',
  'caregiverSignature',
];

export const SERVICE_PLAN_FIELD_LABEL: Record<ServicePlanErrorKey, string> = {
  patientId: 'Client',
  address: 'Address',
  diagnosis: 'Diagnosis',
  functionalLimitations: 'Client functional limitations',
  cognitiveStatus: 'Cognitive and emotional status',
  serviceTypes: 'Types of services required',
  nutritionalNeeds: 'Nutritional needs',
  allergies: 'Allergies',
  startOfServiceDate: 'Start of service date',
  expectedTimesFrequency: 'Expected times and frequency of service delivery',
  schedule: 'Expected times and frequency of service delivery',
  visitLength: 'Time staff remain in the home per visit',
  expectedDuration: 'Expected duration of services',
  descriptionOfServices: 'Description of services to be provided',
  regularDiet: 'Regular diet',
  tubBath: 'Tub bath',
  bedBath: 'Bed bath',
  shower: 'Shower',
  lotionToBack: 'Applying lotion to back',
  physicianName: 'Physician',
  physicianOrdersDate: 'Physician orders date',
  goals: 'Goals and objectives',
  medications: 'Medications',
  dischargePlans: 'Discharge plans',
  developedWith: 'Who took part in planning',
  developedWithNotes: 'Participant names and relationship',
  developedDate: 'Date the plan was developed',
  developedMethod: 'How the plan was developed',
  rightsExplained: 'Rights explained',
  declinedReason: 'Why they declined to take part',
  supervisorName: 'Supervisor printed name',
  supervisorCredentials: 'Supervisor credentials',
  signature: 'Supervisor signature',
  caregiverSignerType: 'Who is signing with the nurse',
  caregiverName: 'Caregiver printed name',
  caregiverRelationship: 'Caregiver relationship or title',
  caregiverSignature: 'Caregiver signature',
  teachingPlan: 'Teaching plan',
  goalProgress: 'Progress on goals',
  gappPeriodEnd: 'GAPP approval period',
};

const isYesNo = (v: unknown): v is YesNo => v === 'yes' || v === 'no';
const filled = (v: string) => v.trim().length > 0;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isRev2 = (p: Pick<ServicePlanInput, 'formRev'>) => Number(p.formRev) >= 2;

// ---------------------------------------------------------------------------
// The weekly schedule (rev 2). The state's guidance reads "times and
// frequency" as which days and what time of day, a.m. or p.m., and "duration"
// as how long staff remain in the home.
// ---------------------------------------------------------------------------

const minutesOf = (t: string): number => (HHMM.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : NaN);

/** Hours for one day's shift; 0 when the day is not fully entered. */
export function dayHours(d: PlanDayTimes | undefined): number {
  if (!d) return 0;
  const a = minutesOf(d.in);
  const b = minutesOf(d.out);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  const mins = b > a ? b - a : b - a + 24 * 60;
  return mins / 60;
}

export const usedDays = (s: PlanSchedule): PlanDayKey[] => PLAN_DAYS.map((d) => d.key).filter((k) => dayHours(s[k]) > 0);

export const weeklyHours = (s: PlanSchedule): number => PLAN_DAYS.reduce((sum, d) => sum + dayHours(s[d.key]), 0);

/** 8 -> "8", 7.5 -> "7.5", 7.333 -> "7.33" */
export const hoursLabel = (n: number): string => String(Math.round(n * 100) / 100);

/** "13:30" -> "1:30 p.m." */
export function time12(t: string): string {
  if (!HHMM.test(t)) return '';
  const h = Number(t.slice(0, 2));
  return `${h % 12 === 0 ? 12 : h % 12}:${t.slice(3, 5)} ${h < 12 ? 'a.m.' : 'p.m.'}`;
}

/** One line per scheduled day: "Monday: 8:00 a.m. to 4:00 p.m. (8 hours)". */
export function scheduleLines(s: PlanSchedule): string[] {
  return PLAN_DAYS.filter((d) => dayHours(s[d.key]) > 0).map(
    (d) => `${d.name}: ${time12(s[d.key].in)} to ${time12(s[d.key].out)} (${hoursLabel(dayHours(s[d.key]))} hours)`,
  );
}

/** A starting answer for "time staff remain in the home per visit". */
export function suggestedVisitLength(s: PlanSchedule): string {
  const hrs = usedDays(s).map((k) => dayHours(s[k]));
  if (hrs.length === 0) return '';
  const lo = Math.min(...hrs);
  const hi = Math.max(...hrs);
  return lo === hi ? `${hoursLabel(lo)} hours per visit` : `${hoursLabel(lo)} to ${hoursLabel(hi)} hours per visit`;
}

/** Initial or Revision. A "reviewed, no changes" is its own document. */
export const planTypeLabel = (p: Pick<ServicePlanInput, 'revisesPlanId'>): string => (p.revisesPlanId ? 'Revision' : 'Initial');

export function planMethodLabel(key: string): string {
  return PLAN_METHODS.find((m) => m.key === key)?.label || '';
}

/** Rows the supervisor actually used: a row left completely blank is ignored. */
export function usedGoals(goals: ServicePlanGoal[]): ServicePlanGoal[] {
  return goals.filter((g) => filled(g.goal) || filled(g.objective));
}

/**
 * Field-level validation, one message per field, keyed for the escort.
 * Every narrative line on the paper form is required so a surveyor never
 * finds a blank; "None" is an acceptable answer where that is the truth.
 * Special treatments, special equipment, behaviors and the special-diet
 * boxes are the form's own optional lines and stay optional.
 */
export function validateServicePlan(p: ServicePlanInput): ServicePlanFieldErrors {
  const e: ServicePlanFieldErrors = {};
  if (!filled(p.patientId)) e.patientId = 'Choose the client.';
  if (!filled(p.address)) e.address = "Enter the client's address.";
  if (!filled(p.diagnosis)) e.diagnosis = 'Enter the diagnosis.';
  if (!filled(p.functionalLimitations)) e.functionalLimitations = "Describe the client's functional limitations.";
  if (p.serviceTypes.length === 0) e.serviceTypes = 'Check at least one type of service.';
  if (!filled(p.nutritionalNeeds)) e.nutritionalNeeds = 'Describe the nutritional needs, or write "None".';
  if (!filled(p.allergies)) e.allergies = 'List the allergies, or write "No known allergies".';
  const rev2 = isRev2(p);
  const nursing = p.serviceTypes.includes('nursing');
  if (rev2) {
    if (!filled(p.cognitiveStatus)) e.cognitiveStatus = "Describe the client's cognitive and emotional status.";
    if (!ISO_DATE.test(p.startOfServiceDate)) e.startOfServiceDate = 'Enter the date services started.';
    const half = PLAN_DAYS.find((d) => filled(p.schedule[d.key].in) !== filled(p.schedule[d.key].out));
    if (half) e.schedule = `Enter both the time in and the time out for ${half.name}, or clear that day.`;
    else if (usedDays(p.schedule).length === 0) e.schedule = 'Enter the time in and time out for at least one day.';
    if (!filled(p.visitLength)) e.visitLength = 'Enter how long staff remain in the home at each visit.';
  } else if (!filled(p.expectedTimesFrequency)) e.expectedTimesFrequency = 'Enter the expected times and frequency of service delivery.';
  if (!filled(p.expectedDuration)) e.expectedDuration = 'Enter the expected duration of services.';
  // Rev 2: the signed task list is the description; the narrative is for
  // anything the list does not say.
  if (!filled(p.descriptionOfServices) && !(rev2 && p.tasks.length > 0)) e.descriptionOfServices = 'Describe the services to be provided.';
  if (!isYesNo(p.regularDiet)) e.regularDiet = 'Answer whether the client is on a regular diet.';
  if (!isYesNo(p.tubBath)) e.tubBath = 'Answer Yes or No for tub bath.';
  if (!isYesNo(p.bedBath)) e.bedBath = 'Answer Yes or No for bed bath.';
  if (rev2 && !isYesNo(p.shower)) e.shower = 'Answer Yes or No for shower.';
  if (!isYesNo(p.lotionToBack)) e.lotionToBack = 'Answer Yes or No for applying lotion to back.';
  if (rev2 && nursing) {
    if (!filled(p.physicianName)) e.physicianName = "Enter the physician whose orders are on file.";
    if (!ISO_DATE.test(p.physicianOrdersDate)) e.physicianOrdersDate = 'Enter the date of the physician orders on file.';
  }
  const goals = usedGoals(p.goals);
  if (goals.length === 0) e.goals = 'Enter at least one goal with its objective.';
  else if (goals.some((g) => !filled(g.goal) || !filled(g.objective))) e.goals = 'Every goal needs an objective, and every objective needs a goal.';
  else if (rev2 && nursing && goals.some((g) => !ISO_DATE.test(g.targetDate || ''))) e.goals = 'Give every goal a target date. Goals for nursing services must be measurable and time referenced.';
  if (!filled(p.medications)) e.medications = 'List the medications, or write "None".';
  if (!filled(p.dischargePlans)) e.dischargePlans = 'Describe the discharge plans.';
  if (rev2) {
    // 111-8-65-.11(1): the plan is established in collaboration with the
    // client and the responsible party. This section is the evidence.
    if (p.participationDeclined) {
      if (!filled(p.declinedReason)) e.declinedReason = 'Say who declined to take part in planning and why.';
    } else {
      if (p.developedWith.length === 0) e.developedWith = 'Check who took part in planning, or record that they declined.';
      if (!filled(p.developedWithNotes)) e.developedWithNotes = 'Enter the name and relationship of each person who took part.';
      if (!ISO_DATE.test(p.developedDate)) e.developedDate = 'Enter the date the plan was developed with them.';
      if (!p.developedMethod) e.developedMethod = 'Choose how the plan was developed with them.';
      if (!p.rightsExplained) e.rightsExplained = 'Confirm they were told they may take part in planning and may accept or refuse services.';
    }
  }
  if (!filled(p.supervisorName)) e.supervisorName = "Enter the supervisor's printed name.";
  if (!filled(p.supervisorCredentials)) e.supervisorCredentials = "Enter the supervisor's credentials (for example RN).";
  if (!p.signature) e.signature = 'Sign the plan.';
  // GAPP manual 916: the nursing care plan names the teaching plan, reports
  // progress on the goals, and is signed by the RN and the caregiver.
  if (isGappPlan(p)) {
    const who = p.caregiverSignerType === 'dfcs' ? 'DFCS representative' : 'caregiver';
    if (!filled(p.teachingPlan)) e.teachingPlan = 'Name the teaching plan (Caregiver Skills Checklist) in use, and what is being taught.';
    if (p.revisesPlanId && !filled(p.goalProgress)) e.goalProgress = 'Report the progress on each goal since the last plan.';
    if (!p.caregiverSignerType) e.caregiverSignerType = 'Choose who is signing the nursing care plan with the nurse.';
    if (!filled(p.caregiverName)) e.caregiverName = `Enter the ${who}'s printed name.`;
    if (!filled(p.caregiverRelationship)) e.caregiverRelationship = p.caregiverSignerType === 'dfcs' ? 'Enter their title and county office.' : 'Enter their relationship to the client.';
    if (!p.caregiverSignature) e.caregiverSignature = `GAPP requires the ${who} to sign the nursing care plan.`;
    if (!!p.gappPeriodStart !== !!p.gappPeriodEnd) e.gappPeriodEnd = 'Enter both dates of the approval period, or leave both blank.';
    else if (p.gappPeriodStart && p.gappPeriodEnd < p.gappPeriodStart) e.gappPeriodEnd = 'The approval period ends before it starts.';
  }
  // Outside GAPP the caregiver block is optional, but half of it is not a signature.
  if (!e.caregiverName && p.caregiverSignature && !filled(p.caregiverName)) e.caregiverName = "Enter the caregiver's printed name, or clear their signature.";
  if (!e.caregiverSignature && filled(p.caregiverName) && !p.caregiverSignature) e.caregiverSignature = 'Have the caregiver sign, or clear their name.';
  return e;
}

/**
 * Coerce whatever arrived (a JSON body, a stored document) into a well-typed
 * input: unknown keys dropped, strings capped, enums checked. Used by the API
 * route before validation and when a plan is read back into the form.
 */
export function sanitizeServicePlanInput(raw: unknown): ServicePlanInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (k: string, max = SERVICE_PLAN_TEXT_MAX) => String(r[k] ?? '').slice(0, max);
  const yn = (k: string): YesNo | '' => (isYesNo(r[k]) ? r[k] : '');
  const serviceTypes = Array.isArray(r.serviceTypes)
    ? SERVICE_TYPES.map((t) => t.key).filter((k) => (r.serviceTypes as unknown[]).includes(k))
    : [];
  const specialDiets = Array.isArray(r.specialDiets)
    ? SPECIAL_DIETS.map((t) => t.key).filter((k) => (r.specialDiets as unknown[]).includes(k))
    : [];
  const developedWith = Array.isArray(r.developedWith)
    ? DEVELOPED_WITH.map((t) => t.key).filter((k) => (r.developedWith as unknown[]).includes(k))
    : [];
  const goals = (Array.isArray(r.goals) ? r.goals : [])
    .slice(0, SERVICE_PLAN_MAX_GOALS)
    .map((g) => {
      const x = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>;
      const targetDate = String(x.targetDate ?? '');
      return { goal: String(x.goal ?? '').slice(0, 1000), objective: String(x.objective ?? '').slice(0, 1000), targetDate: ISO_DATE.test(targetDate) ? targetDate : '' };
    });
  const date = (k: string) => (ISO_DATE.test(String(r[k] ?? '')) ? String(r[k]) : '');
  const rawSchedule = (r.schedule && typeof r.schedule === 'object' ? r.schedule : {}) as Record<string, unknown>;
  const schedule = emptySchedule();
  for (const d of PLAN_DAYS) {
    const x = (rawSchedule[d.key] && typeof rawSchedule[d.key] === 'object' ? rawSchedule[d.key] : {}) as Record<string, unknown>;
    const tin = String(x.in ?? '');
    const tout = String(x.out ?? '');
    schedule[d.key] = { in: HHMM.test(tin) ? tin : '', out: HHMM.test(tout) ? tout : '' };
  }
  const tasks: PlanTask[] = (Array.isArray(r.tasks) ? r.tasks : [])
    .slice(0, SERVICE_PLAN_MAX_TASKS)
    .map((t) => {
      const x = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
      return { name: String(x.name ?? '').trim().slice(0, 200), frequency: String(x.frequency ?? '').trim().slice(0, 200), instructions: String(x.instructions ?? '').trim().slice(0, 1000) };
    })
    .filter((t) => t.name);
  const developedMethod = PLAN_METHODS.find((m) => m.key === r.developedMethod)?.key || '';
  return {
    formRev: Number(r.formRev) >= 2 ? 2 : 1,
    patientId: text('patientId', 128).trim(),
    address: text('address', SERVICE_PLAN_SHORT_MAX),
    diagnosis: text('diagnosis', 1000),
    functionalLimitations: text('functionalLimitations'),
    serviceTypes,
    nutritionalNeeds: text('nutritionalNeeds', 1000),
    allergies: text('allergies', 1000),
    expectedTimesFrequency: text('expectedTimesFrequency', 1000),
    expectedDuration: text('expectedDuration', SERVICE_PLAN_SHORT_MAX),
    descriptionOfServices: text('descriptionOfServices'),
    regularDiet: yn('regularDiet'),
    specialDiets,
    specialDietOther: text('specialDietOther', SERVICE_PLAN_SHORT_MAX),
    specialTreatments: text('specialTreatments', 1000),
    specialEquipment: text('specialEquipment', 1000),
    behaviors: text('behaviors'),
    tubBath: yn('tubBath'),
    bedBath: yn('bedBath'),
    lotionToBack: yn('lotionToBack'),
    goals: goals.length ? goals : [{ goal: '', objective: '' }],
    medications: text('medications'),
    dischargePlans: text('dischargePlans'),
    supervisorName: text('supervisorName', 200),
    supervisorCredentials: text('supervisorCredentials', 60),
    signature: String(r.signature ?? ''),
    caregiverName: text('caregiverName', 200),
    caregiverRelationship: text('caregiverRelationship', 100),
    caregiverSignature: String(r.caregiverSignature ?? ''),
    program: text('program', 40).trim(),
    caregiverSignerType: CAREGIVER_SIGNERS.find((c) => c.key === r.caregiverSignerType)?.key || '',
    teachingPlan: text('teachingPlan', 1500),
    goalProgress: text('goalProgress', 2000),
    gappPeriodStart: date('gappPeriodStart'),
    gappPeriodEnd: date('gappPeriodEnd'),
    developedWith,
    developedWithNotes: text('developedWithNotes', 1000),
    revisesPlanId: text('revisesPlanId', 128).trim(),
    responsiblePartyName: text('responsiblePartyName', 200),
    responsiblePartyRelationship: text('responsiblePartyRelationship', 100),
    cognitiveStatus: text('cognitiveStatus', 1000),
    startOfServiceDate: date('startOfServiceDate'),
    schedule,
    scheduleNotes: text('scheduleNotes', 500),
    visitLength: text('visitLength', SERVICE_PLAN_SHORT_MAX),
    shower: yn('shower'),
    tasks,
    physicianName: text('physicianName', 200),
    physicianOrdersDate: date('physicianOrdersDate'),
    developedDate: date('developedDate'),
    developedMethod,
    rightsExplained: r.rightsExplained === true,
    participationDeclined: r.participationDeclined === true,
    declinedReason: text('declinedReason', 1000),
    clientPreferences: text('clientPreferences', 1000),
  };
}

const sameName = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();

/** A filed plan, opened as the starting point of a revision. The signature and
 *  the signer are never carried over: the new plan is signed fresh. */
export function draftFromPlan(plan: ServicePlanRecord, signer: { name: string; credentials: string }): ServicePlanInput {
  const base = sanitizeServicePlanInput(plan);
  const goals = usedGoals(base.goals).map((g) => ({ ...g }));
  return {
    ...base,
    goals: goals.length ? goals : [{ goal: '', objective: '' }],
    supervisorName: signer.name,
    // A profile without a credential falls back to what the same person
    // typed on the earlier plan, so they don't retype it every revision.
    supervisorCredentials: signer.credentials || (sameName(plan.supervisorName, signer.name) ? base.supervisorCredentials : ''),
    signature: '',
    // A revision is signed, and developed, afresh.
    caregiverName: '',
    caregiverRelationship: '',
    caregiverSignature: '',
    // Progress is reported fresh each time; the teaching plan and the approval
    // period carry over for the supervisor to update.
    goalProgress: '',
    developedWith: [],
    developedWithNotes: '',
    developedDate: '',
    developedMethod: '',
    rightsExplained: false,
    participationDeclined: false,
    declinedReason: '',
    revisesPlanId: plan.id,
    // A revision is always written on the current form, whatever the earlier
    // plan was signed on.
    formRev: SERVICE_PLAN_FORM_REV,
  };
}

export interface MedLine {
  medName: string;
  dose?: string;
  units?: string;
  route?: string;
  frequency: string;
}

/** One line per active order, the way the MAR prints it. */
export function medicationsText(orders: MedLine[]): string {
  return orders
    .map((o) => [o.medName, [o.dose, o.units].filter(Boolean).join(' '), o.route, o.frequency].map((x) => (x || '').trim()).filter(Boolean).join(', '))
    .filter(Boolean)
    .join('\n');
}

export interface TaskLine {
  name: string;
  frequency?: string;
  instructions?: string;
}

/** One line per approved care-plan task, as a starting description of services. */
export function servicesTextFromTasks(tasks: TaskLine[]): string {
  return tasks
    .map((t) => {
      const name = (t.name || '').trim();
      if (!name) return '';
      const freq = (t.frequency || '').trim();
      const notes = (t.instructions || '').trim();
      return `${name}${freq ? ` (${freq})` : ''}${notes ? `: ${notes}` : ''}`;
    })
    .filter(Boolean)
    .join('\n');
}

/** "Trach care (Every shift): suction as needed", the way a task prints. */
export const planTaskLine = (t: PlanTask): string => servicesTextFromTasks([t]);

/**
 * How today's approved task list differs from the list the plan was signed
 * with, by task name (case and punctuation ignored). Empty for a rev 1 plan,
 * which never recorded its tasks.
 */
export function taskListChanges(plan: Pick<ServicePlanInput, 'formRev' | 'tasks'>, currentTaskNames: string[]): { added: string[]; removed: string[] } {
  if (!isRev2(plan)) return { added: [], removed: [] };
  const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const signed = new Set(plan.tasks.map((t) => key(t.name)));
  const live = new Set(currentTaskNames.map(key));
  return {
    added: currentTaskNames.filter((n) => key(n) && !signed.has(key(n))),
    removed: plan.tasks.map((t) => t.name).filter((n) => !live.has(key(n))),
  };
}

/** The paper form's line: "Companion/Sitter, Nursing". */
export function serviceTypesLabel(keys: readonly string[]): string {
  return SERVICE_TYPES.filter((t) => keys.includes(t.key)).map((t) => t.label).join(', ');
}

export function specialDietLabel(keys: readonly string[], other: string): string {
  const parts: string[] = SPECIAL_DIETS.filter((t) => keys.includes(t.key)).map((t) => t.label);
  if (other.trim()) parts.push(`Other: ${other.trim()}`);
  return parts.join(', ');
}

export const yesNoLabel = (v: YesNo | ''): string => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : '');

/** 111-8-65-.11(2): nursing service plans are reviewed and updated at least
 *  every 62 days. Every Heart and Soul client receives nursing, so this is the
 *  clock; a review or a revision restarts it. */
export const SERVICE_PLAN_MAX_DAYS = 62;

export function developedWithLabel(keys: readonly string[], notes: string): string {
  const parts: string[] = DEVELOPED_WITH.filter((t) => keys.includes(t.key)).map((t) => t.label);
  const who = parts.join(', ');
  const n = notes.trim();
  return who && n ? `${who} (${n})` : who || n;
}

/** Latest activity on a plan: its signing or its newest review. */
export function lastReviewedISO(plan: Pick<ServicePlanRecord, 'signedDate' | 'reviews'>): string {
  return [plan.signedDate, ...plan.reviews.map((r) => r.reviewedDate)].filter(Boolean).sort().pop() || '';
}

/** YYYY-MM-DD plus n days, calendar arithmetic in UTC (no DST drift). */
export function addDaysISO(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export interface CurrentRecord {
  diagnosis: string;
  allergies: string;
  diet: string;
  /** Active MAR orders. */
  activeMeds: string[];
  /** Orders no longer active (discontinued, or past their end date). */
  inactiveMeds: string[];
  /** Approved, active care-plan task names. */
  tasks: string[];
}

/**
 * What in today's record the plan no longer matches, in words a nurse can act
 * on. Record fields left blank are not compared; wording that only differs in
 * case or punctuation is not a difference.
 */
export function planDifferences(
  plan: Pick<ServicePlanInput, 'diagnosis' | 'allergies' | 'nutritionalNeeds' | 'medications' | 'descriptionOfServices'> & Partial<Pick<ServicePlanInput, 'formRev' | 'tasks'>>,
  cur: CurrentRecord,
): string[] {
  const out: string[] = [];
  const differs = (planText: string, recordText: string) => !!norm(recordText) && norm(planText) !== norm(recordText);
  if (differs(plan.diagnosis, cur.diagnosis)) out.push(`Diagnosis: the client record now says "${cur.diagnosis.trim()}".`);
  if (differs(plan.allergies, cur.allergies)) out.push(`Allergies: the client record now says "${cur.allergies.trim()}".`);
  if (differs(plan.nutritionalNeeds, cur.diet)) out.push(`Diet: the client record now says "${cur.diet.trim()}".`);
  const meds = norm(plan.medications);
  const active = new Set(cur.activeMeds.map(norm));
  for (const m of cur.activeMeds) if (norm(m) && !meds.includes(norm(m))) out.push(`Medication on the MAR but not in the plan: ${m}.`);
  for (const m of cur.inactiveMeds) if (norm(m) && !active.has(norm(m)) && meds.includes(norm(m))) out.push(`Medication in the plan but no longer active on the MAR: ${m}.`);
  const services = norm(plan.descriptionOfServices);
  const signedTasks = (plan.tasks || []).map((t) => norm(t.name));
  for (const t of cur.tasks) if (norm(t) && !services.includes(norm(t)) && !signedTasks.includes(norm(t))) out.push(`Care-plan task not in the description of services: ${t}.`);
  if (Number(plan.formRev) >= 2) {
    const live = new Set(cur.tasks.map(norm));
    for (const t of plan.tasks || []) if (!live.has(norm(t.name))) out.push(`Task in the plan but no longer on the approved task list: ${t.name}.`);
  }
  return out;
}

/** The Documents category the signed PDF is filed under. */
export const SERVICE_PLAN_DOC_CATEGORY = 'Service Plan';

// ---------------------------------------------------------------------------
// Where a client's service plan stands on a given day. Drives the check on
// the supervisory visit form and the daily reminders.
// ---------------------------------------------------------------------------

export type ServicePlanStage = 'none' | 'overdue' | 'due-soon' | 'current';

export interface ServicePlanStatus {
  stage: ServicePlanStage;
  /** Newest signing or review, YYYY-MM-DD; '' when no plan is on file. */
  lastISO: string;
  /** Review due by (last + 62 days); '' when no plan is on file. */
  dueISO: string;
}

/**
 * `soonDays`: how far ahead counts as "due soon". The supervisory form uses
 * 30 (the plan comes due before the next monthly visit); reminders use 7.
 * A plan due today is due soon, not overdue.
 *
 * `docDates`: dates of the client's non-archived "Service Plan" documents.
 * Most plans before 09/2026 are on paper, filed under Documents; they count,
 * the same evidence the Survey Readiness card uses. A portal plan's signing
 * and reviews file documents too, so either source alone is enough.
 */
export function servicePlanStatus(plan: Pick<ServicePlanRecord, 'signedDate' | 'reviews'> | null, asOfISO: string, soonDays: number, docDates: string[] = []): ServicePlanStatus {
  const lastISO = [plan ? lastReviewedISO(plan) : '', ...docDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))].sort().pop() || '';
  if (!lastISO) return { stage: 'none', lastISO: '', dueISO: '' };
  const dueISO = addDaysISO(lastISO, SERVICE_PLAN_MAX_DAYS);
  const stage: ServicePlanStage = dueISO < asOfISO ? 'overdue' : dueISO <= addDaysISO(asOfISO, soonDays) ? 'due-soon' : 'current';
  return { stage, lastISO, dueISO };
}

/** The stages that need someone to act. */
export const needsServicePlanAction = (stage: string): boolean => stage === 'none' || stage === 'overdue' || stage === 'due-soon';

/** "Overdue since 08/31/2026", "Due by 11/29/2026", "Current through ...", "No service plan on file". */
export function servicePlanStatusLabel(stage: string, dueISO: string): string {
  const us = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : iso);
  switch (stage) {
    case 'none':
      return 'No service plan on file';
    case 'overdue':
      return `Overdue since ${us(dueISO)}`;
    case 'due-soon':
      return `Due by ${us(dueISO)}`;
    case 'current':
      return `Current through ${us(dueISO)}`;
    default:
      return '';
  }
}

/** The supervisory visit's service plan answers (radio values, stored as typed). */
export const SV_PLAN_REVIEW = 'Review the plan now (no changes)';
export const SV_PLAN_REVISE = 'Revise the plan now';
export const SV_PLAN_WRITE = 'Write the plan now';
export const SV_PLAN_NOT_TODAY = 'Not today';

// ---- Drafts: a nurse (or a supervisor) prepares the plan, the supervisor signs ----

/**
 * The working draft of a client's next Service Plan. One per client. It holds
 * the form as typed, never a signature: the supervisor and the caregiver sign
 * on the day the plan is signed, on the device, and signing is what makes it
 * the plan. A draft is not a Service Plan and is never filed or printed.
 */
export interface ServicePlanDraft {
  patientId: string;
  input: ServicePlanInput;
  /** 'ready': the drafter has asked the supervisor to review and sign. */
  status: 'draft' | 'ready';
  startedByUid: string;
  startedByName: string;
  updatedByName: string;
  /** ISO time of the last save. */
  updatedAt: string;
}

/** The form as a draft stores it: no signatures. */
export function draftInput(input: ServicePlanInput): ServicePlanInput {
  return { ...sanitizeServicePlanInput(input), signature: '', caregiverSignature: '' };
}

/** The lines only the signing supervisor completes, at signing. */
export const SIGNING_ONLY_KEYS: readonly ServicePlanErrorKey[] = ['supervisorName', 'supervisorCredentials', 'signature', 'caregiverSignerType', 'caregiverName', 'caregiverRelationship', 'caregiverSignature'];

/** What a drafter must finish before sending the draft to the supervisor:
 *  everything the plan needs except the signing lines. Tasks the drafter
 *  proposed (pending approval) count as the description of services: the
 *  supervisor approves them before signing. */
export function validateDraftForSigning(p: ServicePlanInput, opts: { pendingTasks?: number } = {}): ServicePlanFieldErrors {
  const e = validateServicePlan(p);
  for (const k of SIGNING_ONLY_KEYS) delete e[k];
  if ((opts.pendingTasks || 0) > 0 && p.formRev >= 2) delete e.descriptionOfServices;
  return e;
}

/** Why a plan cannot be signed yet: tasks still waiting for approval. */
export function pendingTasksMessage(count: number): string {
  return count === 1
    ? 'One task on the task list is waiting for approval. Approve it or remove it in the Tasks step, then sign.'
    : `${count} tasks on the task list are waiting for approval. Approve or remove them in the Tasks step, then sign.`;
}
