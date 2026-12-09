import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';
import { BRAND_LOGO_DATA_URL, BRAND_LOGO_ASPECT } from './brandLogo';
import {
  addDaysISO,
  caregiverSignerLine,
  dayHours,
  developedWithLabel,
  hoursLabel,
  PLAN_DAYS,
  planMethodLabel,
  planTaskLine,
  planTypeLabel,
  SERVICE_PLAN_MAX_DAYS,
  serviceTypesLabel,
  specialDietLabel,
  time12,
  usedGoals,
  weeklyHours,
  yesNoLabel,
  type ServicePlanRecord,
} from '@/lib/servicePlanShared';
import { formatDateUS } from '@/lib/dateFormat';
import type { StaffLogRow } from '@/lib/servicePlanStaffReview';

// Two layouts, chosen by the form revision the plan was signed on. Rev 1 is
// the two-page form of 09/2026 and prints exactly as it always has. Rev 2
// follows the paper form in the policy manual, section for section: Client
// Information, Services and Schedule, Health Information, Goals and
// Objectives, Discharge Plan, Plan Development, and the supervisor's
// signature. No client or guardian signature line: the rule asks for their
// participation, which Plan Development records.
//
// The signed Service Plan, laid out like the agency's paper form: identity
// lines, the service lines, the diet and personal-care answers, the goals and
// objectives table, medications, discharge plans, and the supervisor's
// signature. Letterhead matches the other filed documents. Printed, so no em
// or en dashes.

const CORAL = '#DE5B4A';
const INK = '#1f2937';
const MUTED = '#4b5563';
const RULE = '#9ca3af';
const LOGO_W = 110;

const s = StyleSheet.create({
  page: { paddingTop: 28, paddingBottom: 46, paddingHorizontal: 54, fontSize: 10, fontFamily: 'Helvetica', color: INK },
  header: { alignItems: 'center', marginBottom: 2 },
  logo: { width: LOGO_W, height: LOGO_W / BRAND_LOGO_ASPECT, marginBottom: 3 },
  company: { fontSize: 10.5, fontFamily: 'Helvetica-Bold' },
  contact: { fontSize: 8, color: MUTED, marginTop: 1 },
  headerRule: { borderBottomWidth: 1.5, borderBottomColor: CORAL, marginTop: 5, marginBottom: 8 },
  title: { fontSize: 15, fontFamily: 'Helvetica-Bold', textAlign: 'center', marginBottom: 10, letterSpacing: 0.5 },
  row: { flexDirection: 'row', marginBottom: 4 },
  label: { fontFamily: 'Helvetica-Bold', flexShrink: 0, maxWidth: 220, paddingRight: 5 },
  value: { fontSize: 10, lineHeight: 1.3 },
  inline: { marginBottom: 4, fontSize: 10, lineHeight: 1.3 },
  block: { marginBottom: 5 },
  blockLabel: { fontFamily: 'Helvetica-Bold', marginBottom: 2 },
  blockValue: { fontSize: 10, lineHeight: 1.3, paddingLeft: 2 },
  twoUp: { flexDirection: 'row', gap: 18 },
  half: { flex: 1 },
  section: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 6, marginBottom: 6, paddingBottom: 2, borderBottomWidth: 0.75, borderBottomColor: RULE },
  table: { borderWidth: 0.75, borderColor: RULE, marginBottom: 8 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.75, borderBottomColor: RULE },
  trLast: { flexDirection: 'row' },
  th: { flex: 1, padding: 5, fontFamily: 'Helvetica-Bold', backgroundColor: '#f3f4f6', textAlign: 'center' },
  td: { flex: 1, padding: 5 },
  cell: { fontSize: 10, lineHeight: 1.3 },
  tdLeft: { borderRightWidth: 0.75, borderRightColor: RULE },
  sigBlock: { marginTop: 14, flexDirection: 'row', alignItems: 'flex-end', gap: 30 },
  sigCol: { flex: 1 },
  sigLine: { borderTopWidth: 0.75, borderTopColor: INK, paddingTop: 3, fontSize: 8.5, color: MUTED },
  sigImage: { width: 190, height: 60 },
  reviewRow: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: RULE },
  reviewSig: { width: 110, height: 35 },
  planLine: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8, fontSize: 10 },
  dayTh: { flex: 1, paddingVertical: 3, paddingHorizontal: 2, fontFamily: 'Helvetica-Bold', backgroundColor: '#f3f4f6', textAlign: 'center', fontSize: 9, borderLeftWidth: 0.75, borderLeftColor: RULE },
  dayTd: { flex: 1, paddingVertical: 3, paddingHorizontal: 2, textAlign: 'center', fontSize: 9, borderLeftWidth: 0.75, borderLeftColor: RULE },
  dayLabel: { width: 54, paddingVertical: 3, paddingHorizontal: 4, fontFamily: 'Helvetica-Bold', fontSize: 9 },
  taskRow: { flexDirection: 'row', marginBottom: 2, paddingLeft: 2 },
  taskNo: { width: 18, fontSize: 10, lineHeight: 1.3 },
  taskText: { flex: 1, fontSize: 10, lineHeight: 1.3 },
  targetCol: { flexGrow: 0, flexShrink: 0, flexBasis: 80, width: 80 },
  note: { fontSize: 8.5, color: MUTED, lineHeight: 1.3, marginTop: 2 },
  footer: { position: 'absolute', bottom: 20, left: 54, right: 54, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: MUTED },
});

// Whole words only: react-pdf hyphenates by default ("in-juries").
const noHyphen = (word: string) => [word];

/** Multi-line text, one Text per line. A single Text with embedded newlines
 *  renders nearly double-spaced in react-pdf. */
function Lines({ text, style, grow }: { text: string; style?: Style; grow?: boolean }) {
  const lines = (text || ' ').split(/\r?\n/);
  return (
    <View style={grow ? { flex: 1 } : undefined}>
      {lines.map((l, i) => (
        <Text key={i} style={style} hyphenationCallback={noHyphen}>{l || ' '}</Text>
      ))}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.row} wrap={false}>
      <Text style={s.label} hyphenationCallback={noHyphen}>{label}:</Text>
      <Lines text={value} style={s.value} grow />
    </View>
  );
}

/** Label and value run together, for the short answers set side by side. */
function Inline({ label, value }: { label: string; value: string }) {
  return (
    <Text style={s.inline} hyphenationCallback={noHyphen}>
      <Text style={{ fontFamily: 'Helvetica-Bold' }}>{label}: </Text>
      {value}
    </Text>
  );
}

function Block({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.block}>
      <Text style={s.blockLabel}>{label}:</Text>
      <Lines text={value} style={s.blockValue} />
    </View>
  );
}

export interface ServicePlanPdfProps {
  plan: ServicePlanRecord;
  /** Already formatted for print (MM/DD/YYYY). */
  dob: string;
  signedDate: string;
  /** Staff who have confirmed reading this plan. Omitted on the filed copy. */
  staffLog?: StaffLogRow[];
}

/** MM/DD/YYYY from YYYY-MM-DD, without the date helper's timezone concerns. */
const usDate = (iso: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '');

/** The rev 2 body: the paper form in the policy manual, section for section. */
function Rev2Body({ plan, dob, signedDate }: ServicePlanPdfProps) {
  const goals = usedGoals(plan.goals);
  const nursing = plan.serviceTypes.includes('nursing');
  const showTarget = goals.some((g) => g.targetDate);
  const developed = developedWithLabel(plan.developedWith, plan.developedWithNotes);
  const rows: { label: string; cell: (k: (typeof PLAN_DAYS)[number]['key']) => string }[] = [
    { label: 'Time In', cell: (k) => (dayHours(plan.schedule[k]) ? time12(plan.schedule[k].in) : '') },
    { label: 'Time Out', cell: (k) => (dayHours(plan.schedule[k]) ? time12(plan.schedule[k].out) : '') },
    { label: 'Hours', cell: (k) => (dayHours(plan.schedule[k]) ? hoursLabel(dayHours(plan.schedule[k])) : '') },
  ];
  return (
    <>
      <View style={s.planLine}>
        <Inline label="Plan Type" value={planTypeLabel(plan)} />
        <Inline label="Plan Date" value={signedDate} />
      </View>

      <Text style={s.section} minPresenceAhead={60}>Client Information</Text>
      <View style={s.twoUp}>
        <View style={s.half}><Row label="Name of Client" value={plan.clientName} /></View>
        <View style={{ width: 150 }}><Inline label="Date of Birth" value={dob} /></View>
      </View>
      <Row label="Address" value={plan.address} />
      <Row
        label="Responsible Party / Legal Guardian"
        value={plan.responsiblePartyName ? `${plan.responsiblePartyName}${plan.responsiblePartyRelationship ? ` (${plan.responsiblePartyRelationship})` : ''}` : 'None; the client is their own responsible party'}
      />
      <Row label="Diagnoses" value={plan.diagnosis} />
      <Block label="Client Functional Limitations" value={plan.functionalLimitations} />
      <Block label="Cognitive and Emotional Status" value={plan.cognitiveStatus} />
      <Block label="Behaviors that may interfere with delivering services" value={plan.behaviors || 'None'} />
      <Row label="Allergies" value={plan.allergies} />
      <Row label="Nutritional Needs" value={plan.nutritionalNeeds} />

      <Text style={s.section} minPresenceAhead={60}>Services and Schedule</Text>
      <Row label="Types of Services Required" value={serviceTypesLabel(plan.serviceTypes)} />
      <View style={s.twoUp}>
        <View style={s.half}><Inline label="Start of Service Date" value={usDate(plan.startOfServiceDate)} /></View>
        <View style={s.half}><Inline label="Expected Duration of Services" value={plan.expectedDuration} /></View>
      </View>
      <Text style={s.blockLabel}>Expected Times and Frequency of Service Delivery:</Text>
      <View style={s.table} wrap={false}>
        <View style={s.tr}>
          <Text style={s.dayLabel}> </Text>
          {PLAN_DAYS.map((d) => <Text key={d.key} style={s.dayTh}>{d.label}</Text>)}
        </View>
        {rows.map((r, i) => (
          <View key={r.label} style={i === rows.length - 1 ? s.trLast : s.tr}>
            <Text style={s.dayLabel}>{r.label}</Text>
            {PLAN_DAYS.map((d) => <Text key={d.key} style={s.dayTd}>{r.cell(d.key) || ' '}</Text>)}
          </View>
        ))}
      </View>
      <View style={s.twoUp}>
        <View style={s.half}><Inline label="Time Staff Remain in the Home per Visit" value={plan.visitLength} /></View>
        <View style={{ width: 170 }}><Inline label="Total Hours per Week" value={hoursLabel(weeklyHours(plan.schedule))} /></View>
      </View>
      {plan.scheduleNotes ? <Row label="Schedule Notes" value={plan.scheduleNotes} /> : null}

      <Text style={s.blockLabel}>Description of Services and Specific Tasks to be Performed by Staff:</Text>
      {plan.tasks.map((t, i) => (
        <View key={i} style={s.taskRow} wrap={false}>
          <Text style={s.taskNo}>{i + 1}.</Text>
          <Text style={s.taskText} hyphenationCallback={noHyphen}>{planTaskLine(t)}</Text>
        </View>
      ))}
      {plan.descriptionOfServices ? <View style={{ marginTop: plan.tasks.length ? 3 : 0 }}><Lines text={plan.descriptionOfServices} style={s.blockValue} /></View> : null}
      <View style={[s.twoUp, { marginTop: 5 }]}>
        <View style={s.half}><Inline label="Tub Bath" value={yesNoLabel(plan.tubBath)} /></View>
        <View style={s.half}><Inline label="Shower" value={yesNoLabel(plan.shower)} /></View>
        <View style={s.half}><Inline label="Bed Bath" value={yesNoLabel(plan.bedBath)} /></View>
        <View style={s.half}><Inline label="Lotion to Back" value={yesNoLabel(plan.lotionToBack)} /></View>
      </View>

      <Text style={s.section} minPresenceAhead={60}>Health Information</Text>
      <View style={s.twoUp}>
        <View style={{ width: 150 }}><Inline label="Regular Diet" value={yesNoLabel(plan.regularDiet)} /></View>
        <View style={s.half}><Inline label="Special Diet" value={specialDietLabel(plan.specialDiets, plan.specialDietOther) || 'None'} /></View>
      </View>
      <Block label="Medications" value={plan.medications} />
      <Row label="Special Treatments" value={plan.specialTreatments || 'None'} />
      <Row label="Special Equipment" value={plan.specialEquipment || 'None'} />
      <Row
        label="Physician Orders"
        value={nursing ? `On file, dated ${usDate(plan.physicianOrdersDate)}. Physician: ${plan.physicianName}` : 'Not applicable (no nursing services)'}
      />

      <Text style={s.section} minPresenceAhead={60}>Goals and Objectives</Text>
      <View style={s.table}>
        <View style={s.tr}>
          <Text style={[s.th, s.tdLeft]}>Goal</Text>
          <Text style={[s.th, showTarget ? s.tdLeft : {}]}>Measurable Objective</Text>
          {showTarget ? <Text style={[s.th, s.targetCol]} hyphenationCallback={noHyphen}>Target Date</Text> : null}
        </View>
        {goals.map((g, i) => (
          <View key={i} style={i === goals.length - 1 ? s.trLast : s.tr} wrap={false}>
            <View style={[s.td, s.tdLeft]}><Lines text={g.goal} style={s.cell} /></View>
            <View style={[s.td, showTarget ? s.tdLeft : {}]}><Lines text={g.objective} style={s.cell} /></View>
            {showTarget ? <View style={[s.td, s.targetCol]}><Text style={[s.cell, { textAlign: 'center' }]}>{usDate(g.targetDate || '') || ' '}</Text></View> : null}
          </View>
        ))}
      </View>

      <Text style={s.section} minPresenceAhead={60}>Discharge Plan</Text>
      <Lines text={plan.dischargePlans} style={s.blockValue} />

      <View wrap={false}>
        <Text style={s.section} minPresenceAhead={60}>Plan Development</Text>
        {plan.participationDeclined ? (
          <Block label="The client or responsible party declined to take part in planning" value={plan.declinedReason} />
        ) : (
          <>
            <Row label="Developed in Collaboration With" value={developed} />
            <View style={s.twoUp}>
              <View style={s.half}><Inline label="Date" value={usDate(plan.developedDate)} /></View>
              <View style={s.half}><Inline label="Method" value={planMethodLabel(plan.developedMethod)} /></View>
            </View>
            <Text style={s.inline} hyphenationCallback={noHyphen}>
              The client or responsible party was informed of the right to take part in planning care and to accept or refuse services.
            </Text>
          </>
        )}
        {plan.clientPreferences ? <Block label="Client or Responsible Party Preferences" value={plan.clientPreferences} /> : null}
        <Text style={s.note} hyphenationCallback={noHyphen}>
          This plan was completed by the service supervisor{plan.startOfServiceDate ? ` (start of service ${usDate(plan.startOfServiceDate)})` : ''}. {nursing
            ? `Plans for nursing services are reviewed and updated at least every ${SERVICE_PLAN_MAX_DAYS} days. First review due by ${usDate(addDaysISO(plan.signedDate, SERVICE_PLAN_MAX_DAYS))}.`
            : 'The plan is reviewed and updated at each supervisory visit.'}
        </Text>
      </View>
    </>
  );
}

export default function ServicePlanPDF({ plan, dob, signedDate, staffLog = [] }: ServicePlanPdfProps) {
  const goals = usedGoals(plan.goals);
  const rev2 = plan.formRev >= 2;
  return (
    <Document title={`Service Plan: ${plan.clientName}`} author="Heart and Soul Healthcare, LLC">
      <Page size="LETTER" style={s.page}>
        <View style={s.header} fixed>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop */}
          <Image src={BRAND_LOGO_DATA_URL} style={s.logo} />
          <Text style={s.company}>Heart and Soul Healthcare, LLC</Text>
          <Text style={s.contact}>1372 Peachtree St NE, Atlanta, GA 30309   |   Phone: (678) 644-0337</Text>
        </View>
        <View style={s.headerRule} fixed />
        <Text style={s.title}>Service Plan</Text>

        {rev2 ? <Rev2Body plan={plan} dob={dob} signedDate={signedDate} /> : (
        <>
        <View style={s.twoUp}>
          <View style={s.half}>
            <Row label="Name of Client" value={plan.clientName} />
          </View>
          <View style={{ width: 150 }}>
            <Inline label="Date of Birth" value={dob} />
          </View>
        </View>
        <Row label="Address" value={plan.address} />
        <Row label="Diagnosis" value={plan.diagnosis} />
        <Block label="Client Functional Limitations" value={plan.functionalLimitations} />
        <Row label="Types of Services Required" value={serviceTypesLabel(plan.serviceTypes)} />
        <Row label="Nutritional Needs" value={plan.nutritionalNeeds} />
        <Row label="Allergies" value={plan.allergies} />
        <Block label="Expected Times and Frequency of Service Delivery" value={plan.expectedTimesFrequency} />
        <Row label="Expected Duration of Services" value={plan.expectedDuration} />
        <Block label="Description of Services to be Provided" value={plan.descriptionOfServices} />

        <Text style={s.section}>Diet and Personal Care</Text>
        <View style={s.twoUp}>
          <View style={{ width: 150 }}>
            <Inline label="Regular Diet" value={yesNoLabel(plan.regularDiet)} />
          </View>
          <View style={s.half}>
            <Inline label="Special Diet" value={specialDietLabel(plan.specialDiets, plan.specialDietOther) || 'None'} />
          </View>
        </View>
        <Row label="Special Treatments" value={plan.specialTreatments || 'None'} />
        <Row label="Special Equipment" value={plan.specialEquipment || 'None'} />
        <Block label="Behaviors that may interfere with delivering services" value={plan.behaviors || 'None'} />
        <View style={s.twoUp}>
          <View style={s.half}>
            <Inline label="Tub Bath" value={yesNoLabel(plan.tubBath)} />
          </View>
          <View style={s.half}>
            <Inline label="Bed Bath" value={yesNoLabel(plan.bedBath)} />
          </View>
          <View style={s.half}>
            <Inline label="Applying Lotion to Back" value={yesNoLabel(plan.lotionToBack)} />
          </View>
        </View>

        <Text style={s.section}>Goals and Objectives</Text>
        <View style={s.table}>
          <View style={s.tr}>
            <Text style={[s.th, s.tdLeft]}>Goals</Text>
            <Text style={s.th}>Objectives</Text>
          </View>
          {goals.map((g, i) => (
            <View key={i} style={i === goals.length - 1 ? s.trLast : s.tr} wrap={false}>
              <View style={[s.td, s.tdLeft]}><Lines text={g.goal} style={s.cell} /></View>
              <View style={s.td}><Lines text={g.objective} style={s.cell} /></View>
            </View>
          ))}
        </View>

        <Block label="Medications" value={plan.medications} />
        <Block label="Discharge Plans" value={plan.dischargePlans} />
        {developedWithLabel(plan.developedWith, plan.developedWithNotes) ? (
          <Row label="Plan Developed With" value={developedWithLabel(plan.developedWith, plan.developedWithNotes)} />
        ) : null}
        </>
        )}

        <View style={s.sigBlock} wrap={false}>
          <View style={s.sigCol}>
            <Text style={{ marginBottom: 3 }}>{plan.supervisorName}{plan.supervisorCredentials ? `, ${plan.supervisorCredentials}` : ''}</Text>
            <Text style={s.sigLine}>Supervisor Printed Name/Credentials</Text>
          </View>
          <View style={s.sigCol}>
            {plan.signature ? (
              // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
              <Image src={plan.signature} style={s.sigImage} />
            ) : (
              <View style={{ height: 60 }} />
            )}
            <Text style={s.sigLine}>Supervisor Signature/Date: {signedDate}</Text>
          </View>
        </View>

        {plan.caregiverSignature ? (
          <View style={s.sigBlock} wrap={false}>
            <View style={s.sigCol}>
              <Text style={{ marginBottom: 3 }}>{plan.caregiverName}{plan.caregiverRelationship ? ` (${plan.caregiverRelationship})` : ''}</Text>
              <Text style={s.sigLine}>{rev2 ? `${caregiverSignerLine(plan)} Printed Name/${plan.caregiverSignerType === 'dfcs' ? 'Title and Office' : 'Relationship'} (GAPP nursing care plan)` : 'Caregiver Printed Name/Relationship'}</Text>
            </View>
            <View style={s.sigCol}>
              {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop */}
              <Image src={plan.caregiverSignature} style={s.sigImage} />
              <Text style={s.sigLine}>{caregiverSignerLine(plan)} Signature/Date: {signedDate}</Text>
            </View>
          </View>
        ) : null}

        {plan.reviews.length > 0 ? (
          <View>
            <Text style={s.section}>Reviews Since Signing</Text>
            {plan.reviews.map((r) => (
              <View key={r.id} style={s.reviewRow} wrap={false}>
                <View style={{ flex: 1 }}>
                  <Text style={s.value}>
                    <Text style={{ fontFamily: 'Helvetica-Bold' }}>{formatDateUS(r.reviewedDate)}: </Text>
                    Reviewed by {r.reviewerName}{r.reviewerCredentials ? `, ${r.reviewerCredentials}` : ''}. No changes to the plan.
                  </Text>
                  {r.note ? <Lines text={`Note: ${r.note}`} style={s.value} /> : null}
                </View>
                {r.signature ? (
                  // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
                  <Image src={r.signature} style={s.reviewSig} />
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {staffLog.length > 0 ? (
          <View>
            <Text style={s.section} minPresenceAhead={60}>Staff Review Log</Text>
            <Text style={[s.note, { marginTop: 0, marginBottom: 4 }]} hyphenationCallback={noHyphen}>
              Each staff member below opened this plan in the agency portal and confirmed reading it before providing care. The portal keeps the dated record.
            </Text>
            <View style={s.table}>
              <View style={s.tr}>
                <Text style={[s.th, s.tdLeft, { flex: 2 }]}>Staff Name/Credentials</Text>
                <Text style={[s.th, s.tdLeft]}>Date Reviewed</Text>
                <Text style={s.th}>Plan Date</Text>
              </View>
              {staffLog.map((r, i) => (
                <View key={i} style={i === staffLog.length - 1 ? s.trLast : s.tr} wrap={false}>
                  <View style={[s.td, s.tdLeft, { flex: 2 }]}>
                    <Text style={s.cell}>{r.name}{r.credential ? `, ${r.credential}` : ''}{r.note ? ` (${r.note})` : ''}</Text>
                  </View>
                  <View style={[s.td, s.tdLeft]}><Text style={[s.cell, { textAlign: 'center' }]}>{r.reviewedDate}</Text></View>
                  <View style={s.td}><Text style={[s.cell, { textAlign: 'center' }]}>{signedDate}</Text></View>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={s.footer} fixed>
          <Text>Confidential: contains protected health information.</Text>
          <Text render={({ pageNumber, totalPages }) => `Service Plan Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
