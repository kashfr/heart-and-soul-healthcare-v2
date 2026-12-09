import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';
import { BRAND_LOGO_DATA_URL, BRAND_LOGO_ASPECT } from './brandLogo';
import {
  caregiverSignerLine,
  planTaskLine,
  planTypeLabel,
  scheduleLines,
  serviceTypesLabel,
  usedGoals,
  weeklyHours,
  hoursLabel,
  type ServicePlanRecord,
} from '@/lib/servicePlanShared';

// The GAPP Provider Nursing Care Plan (GAPP manual section 916), printed from
// a signed Service Plan for a GAPP member. Section 916 asks for four things
// and each has its own heading here: the plan carries out the physician's
// plan of treatment, it names the individualized teaching plan, it reports
// progress on the goals, and it is signed and dated by the provider RN and the
// member's caregiver (for a child in foster care, the DFCS representative).
// It is a second document, so the Service Plan a state surveyor reads stays
// the PHCP form and nothing more. Printed, so no em or en dashes.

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
  title: { fontSize: 15, fontFamily: 'Helvetica-Bold', textAlign: 'center', letterSpacing: 0.5 },
  subtitle: { fontSize: 9, color: MUTED, textAlign: 'center', marginTop: 2, marginBottom: 10 },
  planLine: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8, fontSize: 10 },
  section: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 6, marginBottom: 6, paddingBottom: 2, borderBottomWidth: 0.75, borderBottomColor: RULE },
  row: { flexDirection: 'row', marginBottom: 4 },
  label: { fontFamily: 'Helvetica-Bold', flexShrink: 0, maxWidth: 220, paddingRight: 5 },
  value: { fontSize: 10, lineHeight: 1.3 },
  twoUp: { flexDirection: 'row', gap: 18 },
  half: { flex: 1 },
  block: { marginBottom: 5 },
  blockLabel: { fontFamily: 'Helvetica-Bold', marginBottom: 2 },
  blockValue: { fontSize: 10, lineHeight: 1.3, paddingLeft: 2 },
  table: { borderWidth: 0.75, borderColor: RULE, marginBottom: 8 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.75, borderBottomColor: RULE },
  trLast: { flexDirection: 'row' },
  th: { flex: 1, padding: 5, fontFamily: 'Helvetica-Bold', backgroundColor: '#f3f4f6', textAlign: 'center' },
  td: { flex: 1, padding: 5 },
  cell: { fontSize: 10, lineHeight: 1.3 },
  left: { borderRightWidth: 0.75, borderRightColor: RULE },
  narrow: { flexGrow: 0, flexShrink: 0, flexBasis: 80, width: 80 },
  taskRow: { flexDirection: 'row', marginBottom: 2, paddingLeft: 2 },
  taskNo: { width: 18, fontSize: 10, lineHeight: 1.3 },
  taskText: { flex: 1, fontSize: 10, lineHeight: 1.3 },
  note: { fontSize: 8.5, color: MUTED, lineHeight: 1.3, marginTop: 2 },
  sigBlock: { marginTop: 14, flexDirection: 'row', alignItems: 'flex-end', gap: 30 },
  sigCol: { flex: 1 },
  sigLine: { borderTopWidth: 0.75, borderTopColor: INK, paddingTop: 3, fontSize: 8.5, color: MUTED },
  sigImage: { width: 190, height: 60 },
  footer: { position: 'absolute', bottom: 20, left: 54, right: 54, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: MUTED },
});

const noHyphen = (word: string) => [word];
const usDate = (iso: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '');

function Lines({ text, style, grow }: { text: string; style?: Style; grow?: boolean }) {
  return (
    <View style={grow ? { flex: 1 } : undefined}>
      {(text || ' ').split(/\r?\n/).map((l, i) => (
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

function Block({ label, value }: { label: string; value: string }) {
  return (
    // Short answers stay with their label; long ones may break across pages.
    <View style={s.block} wrap={value.length > 700}>
      <Text style={s.blockLabel}>{label}:</Text>
      <Lines text={value} style={s.blockValue} />
    </View>
  );
}

export interface NursingCarePlanPdfProps {
  plan: ServicePlanRecord;
  /** Already formatted for print (MM/DD/YYYY). */
  dob: string;
  signedDate: string;
  /** Georgia Medicaid member ID from the client record, '' when not on file. */
  medicaidId: string;
}

export default function NursingCarePlanPDF({ plan, dob, signedDate, medicaidId }: NursingCarePlanPdfProps) {
  const goals = usedGoals(plan.goals);
  const period = plan.gappPeriodStart && plan.gappPeriodEnd ? `${usDate(plan.gappPeriodStart)} to ${usDate(plan.gappPeriodEnd)}` : 'Pending approval';
  const hours = weeklyHours(plan.schedule);
  const signer = caregiverSignerLine(plan);
  return (
    <Document title={`Nursing Care Plan, ${plan.clientName}`} author="Heart and Soul Healthcare">
      <Page size="LETTER" style={s.page}>
        <View style={s.header} fixed>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop */}
          <Image src={BRAND_LOGO_DATA_URL} style={s.logo} />
          <Text style={s.company}>Heart and Soul Healthcare, LLC</Text>
          <Text style={s.contact}>1372 Peachtree St NE, Atlanta, GA 30309   |   Phone: (678) 644-0337</Text>
        </View>
        <View style={s.headerRule} fixed />
        <Text style={s.title}>Nursing Care Plan</Text>
        <Text style={s.subtitle}>Georgia Pediatric Program (GAPP) provider nursing care plan</Text>

        <View style={s.planLine}>
          <Text><Text style={{ fontFamily: 'Helvetica-Bold' }}>Plan Type: </Text>{planTypeLabel(plan)}</Text>
          <Text><Text style={{ fontFamily: 'Helvetica-Bold' }}>Plan Date: </Text>{signedDate}</Text>
          <Text><Text style={{ fontFamily: 'Helvetica-Bold' }}>GAPP Approval Period: </Text>{period}</Text>
        </View>

        <Text style={s.section}>Member</Text>
        <View style={s.twoUp}>
          <View style={s.half}><Row label="Name" value={plan.clientName} /></View>
          <View style={{ width: 150 }}><Row label="Date of Birth" value={dob} /></View>
        </View>
        <View style={s.twoUp}>
          <View style={s.half}><Row label="Medicaid Number" value={medicaidId || 'See the client record'} /></View>
          <View style={s.half}><Row label="Caregiver" value={plan.responsiblePartyName ? `${plan.responsiblePartyName}${plan.responsiblePartyRelationship ? ` (${plan.responsiblePartyRelationship})` : ''}` : `${plan.caregiverName}${plan.caregiverRelationship ? ` (${plan.caregiverRelationship})` : ''}`} /></View>
        </View>
        <Row label="Address" value={plan.address} />
        <Row label="Diagnoses" value={plan.diagnosis} />
        <Row label="Allergies" value={plan.allergies} />

        <Text style={s.section} minPresenceAhead={60}>Physician Plan of Treatment</Text>
        <Row label="Physician" value={plan.physicianName || 'See the plan of treatment on file'} />
        <Row label="Orders on File Dated" value={usDate(plan.physicianOrdersDate) || 'See the plan of treatment on file'} />
        <Text style={[s.note, { marginTop: 0, marginBottom: 4 }]} hyphenationCallback={noHyphen}>
          This care plan is the agency&apos;s plan to carry out the physician&apos;s plan of treatment (Appendix T). The physician&apos;s orders govern; medications are given as ordered and charted on the MAR.
        </Text>

        <Text style={s.section} minPresenceAhead={60}>Services and Schedule</Text>
        <Row label="Services" value={serviceTypesLabel(plan.serviceTypes)} />
        <Row label="Schedule" value={[...scheduleLines(plan.schedule), hours ? `Total hours per week: ${hoursLabel(hours)}` : '', plan.scheduleNotes].filter(Boolean).join('\n') || 'See the Service Plan'} />
        <Row label="Length of Each Visit" value={plan.visitLength} />

        <Text style={s.section} minPresenceAhead={60}>Skilled Interventions and Care Tasks</Text>
        {plan.tasks.length > 0 ? (
          plan.tasks.map((t, i) => (
            <View key={i} style={s.taskRow} wrap={false}>
              <Text style={s.taskNo}>{i + 1}.</Text>
              <Text style={s.taskText} hyphenationCallback={noHyphen}>{planTaskLine(t)}</Text>
            </View>
          ))
        ) : (
          <Lines text={plan.descriptionOfServices || 'See the Service Plan'} style={s.blockValue} />
        )}
        {plan.tasks.length > 0 && plan.descriptionOfServices ? <Block label="Additional Description" value={plan.descriptionOfServices} /> : null}
        {plan.specialTreatments ? <Block label="Special Treatments" value={plan.specialTreatments} /> : null}
        {plan.specialEquipment ? <Block label="Equipment" value={plan.specialEquipment} /> : null}
        <Block label="Nutritional Needs" value={plan.nutritionalNeeds} />
        <Block label="Functional Limitations" value={plan.functionalLimitations} />

        <Text style={s.section} minPresenceAhead={60}>Goals</Text>
        <View style={s.table}>
          <View style={s.tr}>
            <Text style={[s.th, s.left]}>Goal</Text>
            <Text style={[s.th, s.left]}>Measurable Objective</Text>
            <Text style={[s.th, s.narrow]}>Target Date</Text>
          </View>
          {goals.map((g, i) => (
            <View key={i} style={i === goals.length - 1 ? s.trLast : s.tr} wrap={false}>
              <View style={[s.td, s.left]}><Lines text={g.goal} style={s.cell} /></View>
              <View style={[s.td, s.left]}><Lines text={g.objective} style={s.cell} /></View>
              <View style={[s.td, s.narrow]}><Text style={[s.cell, { textAlign: 'center' }]}>{usDate(g.targetDate || '')}</Text></View>
            </View>
          ))}
        </View>
        <Block label="Progress on the Goals" value={plan.goalProgress || (plan.revisesPlanId ? '' : 'Initial plan. Progress is reported at each revision.')} />

        <Text style={s.section} minPresenceAhead={60}>Teaching Plan</Text>
        <Lines text={plan.teachingPlan} style={s.blockValue} />
        <Text style={s.note} hyphenationCallback={noHyphen}>
          The individualized teaching plan (Caregiver Skills Checklist) is kept in the home and updated as the caregiver demonstrates each skill.
        </Text>

        <Text style={s.section} minPresenceAhead={60}>Discharge Plan</Text>
        <Lines text={plan.dischargePlans} style={s.blockValue} />

        <View style={s.sigBlock} wrap={false}>
          <View style={s.sigCol}>
            <Text style={{ marginBottom: 3 }}>{plan.supervisorName}{plan.supervisorCredentials ? `, ${plan.supervisorCredentials}` : ''}</Text>
            <Text style={s.sigLine}>Registered Nurse Printed Name/Credentials</Text>
          </View>
          <View style={s.sigCol}>
            {plan.signature ? (
              // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
              <Image src={plan.signature} style={s.sigImage} />
            ) : (
              <View style={{ height: 60 }} />
            )}
            <Text style={s.sigLine}>Registered Nurse Signature/Date: {signedDate}</Text>
          </View>
        </View>

        <View style={s.sigBlock} wrap={false}>
          <View style={s.sigCol}>
            <Text style={{ marginBottom: 3 }}>{plan.caregiverName}{plan.caregiverRelationship ? ` (${plan.caregiverRelationship})` : ''}</Text>
            <Text style={s.sigLine}>{signer} Printed Name/{plan.caregiverSignerType === 'dfcs' ? 'Title and Office' : 'Relationship to Member'}</Text>
          </View>
          <View style={s.sigCol}>
            {plan.caregiverSignature ? (
              // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt prop
              <Image src={plan.caregiverSignature} style={s.sigImage} />
            ) : (
              <View style={{ height: 60 }} />
            )}
            <Text style={s.sigLine}>{signer} Signature/Date: {signedDate}</Text>
          </View>
        </View>

        <Text style={[s.note, { marginTop: 10 }]} hyphenationCallback={noHyphen}>
          Reviewed and revised as often as the member&apos;s condition requires, and at least every GAPP renewal period.
        </Text>

        <View style={s.footer} fixed>
          <Text>Confidential: contains protected health information.</Text>
          <Text render={({ pageNumber, totalPages }) => `Nursing Care Plan Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
