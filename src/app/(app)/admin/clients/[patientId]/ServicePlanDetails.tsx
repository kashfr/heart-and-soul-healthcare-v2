'use client';

import type { CSSProperties, ReactNode } from 'react';
import { formatDateUS } from '@/lib/dateFormat';
import { caregiverSignerLine, isGappPlan, developedWithLabel, hoursLabel, planMethodLabel, planTaskLine, planTypeLabel, scheduleLines, serviceTypesLabel, specialDietLabel, usedGoals, weeklyHours, yesNoLabel, type ServicePlanRecord } from '@/lib/servicePlanShared';

/** The plan's content, read-only: shared by the Service plan tab and the review page. */
export default function ServicePlanDetails({ plan }: { plan: ServicePlanRecord }) {
  const developed = developedWithLabel(plan.developedWith, plan.developedWithNotes);
  // Rev 2 plans carry the schedule grid, the signed task list and the Plan
  // Development record; a rev 1 plan shows exactly what it was signed with.
  const rev2 = plan.formRev >= 2;
  const nursing = plan.serviceTypes.includes('nursing');
  const showTarget = rev2 && usedGoals(plan.goals).some((g) => g.targetDate);
  return (
    <dl style={grid}>
      {rev2 && <Row label="Plan type">{planTypeLabel(plan)}, dated {formatDateUS(plan.signedDate)}</Row>}
      <Row label="Client">{plan.clientName}{plan.dob ? `, DOB ${formatDateUS(plan.dob)}` : ''}</Row>
      <Row label="Address">{plan.address}</Row>
      {rev2 && plan.responsiblePartyName && (
        <Row label="Responsible party">{plan.responsiblePartyName}{plan.responsiblePartyRelationship ? ` (${plan.responsiblePartyRelationship})` : ''}</Row>
      )}
      <Row label="Diagnosis">{plan.diagnosis}</Row>
      <Row label="Functional limitations"><Pre>{plan.functionalLimitations}</Pre></Row>
      {rev2 && <Row label="Cognitive and emotional status"><Pre>{plan.cognitiveStatus}</Pre></Row>}
      <Row label="Services required">{serviceTypesLabel(plan.serviceTypes)}</Row>
      <Row label="Nutritional needs">{plan.nutritionalNeeds}</Row>
      <Row label="Allergies">{plan.allergies}</Row>
      {rev2 ? (
        <>
          <Row label="Start of service">{formatDateUS(plan.startOfServiceDate)}</Row>
          <Row label="Times and frequency">
            <Pre>{scheduleLines(plan.schedule).join('\n')}</Pre>
            <div>Total: {hoursLabel(weeklyHours(plan.schedule))} hours per week{plan.scheduleNotes ? `. ${plan.scheduleNotes}` : ''}</div>
          </Row>
          <Row label="Time in the home per visit">{plan.visitLength}</Row>
        </>
      ) : (
        <Row label="Times and frequency">{plan.expectedTimesFrequency}</Row>
      )}
      <Row label="Expected duration">{plan.expectedDuration}</Row>
      {rev2 && plan.tasks.length > 0 && (
        <Row label="Specific tasks">
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            {plan.tasks.map((t, i) => <li key={i}>{planTaskLine(t)}</li>)}
          </ol>
        </Row>
      )}
      {(!rev2 || plan.descriptionOfServices) && <Row label="Description of services"><Pre>{plan.descriptionOfServices}</Pre></Row>}
      <Row label="Regular diet">{yesNoLabel(plan.regularDiet)}</Row>
      <Row label="Special diet">{specialDietLabel(plan.specialDiets, plan.specialDietOther) || 'None'}</Row>
      <Row label="Special treatments">{plan.specialTreatments || 'None'}</Row>
      <Row label="Special equipment">{plan.specialEquipment || 'None'}</Row>
      <Row label="Behaviors"><Pre>{plan.behaviors || 'None'}</Pre></Row>
      <Row label="Personal care">
        Tub bath: {yesNoLabel(plan.tubBath)} · {rev2 ? `Shower: ${yesNoLabel(plan.shower)} · ` : ''}Bed bath: {yesNoLabel(plan.bedBath)} · Applying lotion to back: {yesNoLabel(plan.lotionToBack)}
      </Row>
      <Row label="Goals and objectives">
        <table style={goalTable}>
          <thead>
            <tr><th style={th}>Goal</th><th style={th}>Objective</th>{showTarget && <th style={th}>Target date</th>}</tr>
          </thead>
          <tbody>
            {usedGoals(plan.goals).map((g, i) => (
              <tr key={i}><td style={td}>{g.goal}</td><td style={td}>{g.objective}</td>{showTarget && <td style={{ ...td, width: 110 }}>{g.targetDate ? formatDateUS(g.targetDate) : ''}</td>}</tr>
            ))}
          </tbody>
        </table>
      </Row>
      <Row label="Medications"><Pre>{plan.medications}</Pre></Row>
      {rev2 && nursing && <Row label="Physician orders">On file, dated {formatDateUS(plan.physicianOrdersDate)}, {plan.physicianName}</Row>}
      <Row label="Discharge plans"><Pre>{plan.dischargePlans}</Pre></Row>
      {rev2 ? (
        <Row label="Plan development">
          {plan.participationDeclined ? (
            <Pre>Declined to take part: {plan.declinedReason}</Pre>
          ) : (
            <>
              <div>{developed}</div>
              <div>{formatDateUS(plan.developedDate)}, {planMethodLabel(plan.developedMethod).toLowerCase()}. Told of the right to take part in planning and to accept or refuse services.</div>
            </>
          )}
          {plan.clientPreferences && <Pre>Preferences: {plan.clientPreferences}</Pre>}
        </Row>
      ) : (
        developed && <Row label="Developed with">{developed}</Row>
      )}
      {isGappPlan(plan) && (
        <>
          <Row label="GAPP approval period">{plan.gappPeriodStart && plan.gappPeriodEnd ? `${formatDateUS(plan.gappPeriodStart)} to ${formatDateUS(plan.gappPeriodEnd)}` : 'Pending approval'}</Row>
          <Row label="Teaching plan"><Pre>{plan.teachingPlan}</Pre></Row>
          {plan.goalProgress && <Row label="Progress on goals"><Pre>{plan.goalProgress}</Pre></Row>}
        </>
      )}
      {plan.draftedByName && <Row label="Drafted by">{plan.draftedByName}; reviewed and signed by {plan.supervisorName}</Row>}
      {plan.caregiverSignature && (
        <Row label={`${caregiverSignerLine(plan)} signature`}>{plan.caregiverName}{plan.caregiverRelationship ? ` (${plan.caregiverRelationship})` : ''}, signed {formatDateUS(plan.signedDate)}</Row>
      )}
    </dl>
  );
}

function Row({ label: l, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt style={dt}>{l}</dt>
      <dd style={dd}>{children}</dd>
    </>
  );
}

function Pre({ children }: { children: ReactNode }) {
  return <span style={{ whiteSpace: 'pre-wrap' }}>{children}</span>;
}

const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(120px, max-content) 1fr', columnGap: 14, rowGap: 9, margin: 0, fontSize: 13.5, color: '#2c3e50' };
const dt: CSSProperties = { fontSize: 11.5, color: '#5c6b7a', textTransform: 'uppercase', letterSpacing: 0.4, paddingTop: 2 };
const dd: CSSProperties = { margin: 0, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.45 };
const goalTable: CSSProperties = { borderCollapse: 'collapse', width: '100%', fontSize: 13 };
const th: CSSProperties = { textAlign: 'left', border: '1px solid #d0d7de', background: '#f8fafc', padding: '5px 8px', fontSize: 12, color: '#5c6b7a' };
const td: CSSProperties = { border: '1px solid #d0d7de', padding: '5px 8px', verticalAlign: 'top', whiteSpace: 'pre-wrap', width: '50%' };
