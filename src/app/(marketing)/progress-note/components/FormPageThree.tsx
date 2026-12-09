'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormPageProps } from '../types';
import styles from '../page.module.css';
import DeselectableRadio, { radioState, radioSubscribe, radioGetSnapshot } from './DeselectableRadio';
import FieldError from './FieldError';
import { rangeValidator } from '../validators';
import SeizureLogSection from './SeizureLogSection';
import HealthcarePlansPanel from './HealthcarePlansPanel';
import ServicePlanReviewPanel from './ServicePlanReviewPanel';
import { servicePlanUnreviewedOnNote } from '@/lib/servicePlanStaffReview';
import { CARE_PLAN_REVIEWED_VALUE, unreviewedPlansOnNote } from '@/lib/healthcarePlanReview';

const getGlobalSnapshotStr = () => String(radioGetSnapshot());

interface FormPageThreeProps extends FormPageProps {
  credential?: string;
  /** True when the selected roster client is flagged as having a feeding
   *  tube — auto-expands the GI section and shows the charting reminder. */
  clientHasFeedingTube?: boolean;
  /** Increment to force the GI section open (submit-gate "take me there"). */
  giExpandSignal?: number;
  /** Roster client is flagged hasSeizureDisorder: the seizure attestation is
   *  required and the Neurological section pre-opens. */
  clientHasSeizureDisorder?: boolean;
  /** Editing a saved note: legacy seizure entries must not block an unrelated edit. */
  isEditMode?: boolean;
  /** Increment to force the Neurological section open (seizure submit gate). */
  neuroExpandSignal?: number;
}

export default function FormPageThree({ formRef, register, watch, setValue, control, credential, clientHasFeedingTube, giExpandSignal, clientHasSeizureDisorder, isEditMode, neuroExpandSignal, errors }: FormPageThreeProps) {
  const showSystemAssessments = credential === 'LPN' || credential === 'RN';
  // Subscribe to radio state so the tube care & feeding block reveals when
  // "Feeding Tube Present" flips to Yes (same pattern as FormPageFour's
  // aspiration-concerns conditional).
  useSyncExternalStore(radioSubscribe, getGlobalSnapshotStr, getGlobalSnapshotStr);
  const feedingTubePresent = radioState['q33_gtubePresent'] === 'Yes';
  const feedingGivenYes = radioState['q33_feedingGiven'] === 'Yes';

  // Healthcare plan review (new notes only). While any of the client's plans
  // is unreviewed by this nurse, "Care plan reviewed at start of shift"
  // cannot be ticked; the submit gate in page.tsx is the enforcement layer.
  const hcpPatientId = String(watch('patientId') || '');
  // The Service Plan is held to the same rule: read it before the box can be ticked.
  const hcpPending = !isEditMode && (unreviewedPlansOnNote({ hcpReviewMeta: watch('hcpReviewMeta') }).length > 0 || servicePlanUnreviewedOnNote({ spReviewMeta: watch('spReviewMeta') }));
  // The note collects every checked box, disabled or not, so a tick restored
  // from a draft must not survive while a plan is still unreviewed.
  const carePlanReviewedRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (hcpPending && carePlanReviewedRef.current) carePlanReviewedRef.current.checked = false;
  }, [hcpPending]);

  // Tube-doc required-field cues. Red only while EMPTY — the highlight
  // clearing is the nurse's feedback that the field is satisfied. The submit
  // gate in page.tsx is the enforcement layer (the form is noValidate and the
  // DOM scan skips collapsed sections); these cues are the guidance layer.
  const tubeReqStyle = { border: '2px solid #c62828', background: '#fff5f5' };
  const tubeReqRadioStyle = { ...tubeReqStyle, borderRadius: 6, padding: '4px 8px' };
  const isBlank = (field: string) => !String(watch(field) || '').trim();
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    activity: false,
    pain: false,
    neuro: false,
    cardio: false,
    respiratory: false,
    gi: false,
    gu: false,
    reproductive: false,
    skin: false,
    behavioral: false,
    endocrine: false,
  });

  // Initialize painScale from RHF value (for edit mode and localStorage restore)
  const watchedScale = watch('q24_scaleUsed') || '';
  const [painScale, setPainScale] = useState<string>(watchedScale);

  // Sync painScale when RHF value changes (e.g., from reset() in edit mode)
  if (watchedScale && watchedScale !== painScale) {
    setPainScale(watchedScale);
  }

  const toggleSection = (section: string) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  // Pre-open the GI section for tube-fed clients so the feeding-tube fields
  // are visible without hunting through collapsed assessments. Runs when the
  // flag flips true (roster loads async); the nurse can still collapse it.
  useEffect(() => {
    if (clientHasFeedingTube) {
      setExpandedSections((prev) => ({ ...prev, gi: true }));
    }
  }, [clientHasFeedingTube]);

  // Submit gate escort: page.tsx bumps this counter when tube documentation
  // is incomplete so the GI section is open by the time we scroll to it.
  useEffect(() => {
    if (giExpandSignal) {
      setExpandedSections((prev) => ({ ...prev, gi: true }));
    }
  }, [giExpandSignal]);

  // Same two escorts for the seizure log inside Neurological.
  useEffect(() => {
    if (clientHasSeizureDisorder) setExpandedSections((prev) => ({ ...prev, neuro: true }));
  }, [clientHasSeizureDisorder]);
  useEffect(() => {
    if (neuroExpandSignal) setExpandedSections((prev) => ({ ...prev, neuro: true }));
  }, [neuroExpandSignal]);

  return (
    <div>
      <div className={styles.section}>
        <span className={styles.sectionLabel}>OBSERVATIONS DURING SHIFT</span>

        {/* Activity Section */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('activity')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.activity ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Activity Level</div>
        </div>
        <div style={{ display: expandedSections.activity ? 'block' : 'none' }}>
            <div className={styles.radioRow}>
              <label>
                <DeselectableRadio
                  name="q23_activityLevel"
                  value="Bed bound"
                />
                Bed bound
              </label>
              <label>
                <DeselectableRadio
                  name="q23_activityLevel"
                  value="Chair bound"
                />
                Chair bound
              </label>
              <label>
                <DeselectableRadio
                  name="q23_activityLevel"
                  value="Ambulates with assistance"
                />
                Ambulates with assistance
              </label>
              <label>
                <DeselectableRadio
                  name="q23_activityLevel"
                  value="Ambulates independently"
                />
                Ambulates independently
              </label>
          </div>
        </div>

        {/* Pain Assessment Section */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('pain')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.pain ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Pain Assessment</div>
        </div>
        <div style={{ display: expandedSections.pain ? 'block' : 'none' }}>
            {/* Scale selection and score — scale first, then score */}
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q24_scaleUsed">Scale Used</label>
                <select
                  className={styles.select}
                  id="q24_scaleUsed"
                  value={painScale}
                  {...register('q24_scaleUsed', {
                    onChange: (e) => setPainScale(e.target.value),
                  })}
                >
                  <option value="">Select Scale...</option>
                  <option value="Numeric (0-10)">Numeric (0-10)</option>
                  <option value="FACES">FACES (Wong-Baker)</option>
                  <option value="FLACC">FLACC (Behavioral)</option>
                  <option value="NIPS">NIPS (Neonatal/Infant)</option>
                  <option value="Verbal">Verbal</option>
                  <option value="N/A">N/A</option>
                </select>
              </div>
              {/* Show pain score only for scales that use numbers */}
              {(painScale === 'Numeric (0-10)' || painScale === '') && (
                <div className={styles.f}>
                  <label className={styles.label} htmlFor="q24_painScore">Pain Score (0-10)</label>
                  <input
                    className={styles.input}
                    type="number"
                    id="q24_painScore"
                    {...register('q24_painScore', {
                      validate: rangeValidator(0, 10, 'Must be 0–10'),
                    })}
                    min="0"
                    max="10"
                  />
                  <FieldError name="q24_painScore" errors={errors} />
                </div>
              )}
            </div>

            {/* FACES Scale */}
            {painScale === 'FACES' && (
              <div style={{ background: '#f9f9f9', padding: '12px', borderRadius: '4px', marginBottom: '12px', borderLeft: '3px solid #3498db' }}>
                <div className={styles.subsec} style={{ color: '#3498db' }}>Wong-Baker FACES Pain Rating Scale</div>
                <p style={{ fontSize: '12px', color: '#666', marginBottom: '8px' }}>Select the face that best matches the patient&apos;s pain level:</p>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q24_painScore" value="0" /> 😊 0 - No Hurt</label>
                  <label><DeselectableRadio name="q24_painScore" value="2" /> 🙂 2 - Hurts Little Bit</label>
                  <label><DeselectableRadio name="q24_painScore" value="4" /> 😐 4 - Hurts Little More</label>
                  <label><DeselectableRadio name="q24_painScore" value="6" /> 🙁 6 - Hurts Even More</label>
                  <label><DeselectableRadio name="q24_painScore" value="8" /> 😢 8 - Hurts Whole Lot</label>
                  <label><DeselectableRadio name="q24_painScore" value="10" /> 😭 10 - Hurts Worst</label>
                </div>
              </div>
            )}

            {/* FLACC Scale */}
            {painScale === 'FLACC' && (
              <div style={{ background: '#f9f9f9', padding: '12px', borderRadius: '4px', marginBottom: '12px', borderLeft: '3px solid #e67e22' }}>
                <div className={styles.subsec} style={{ color: '#e67e22' }}>FLACC Behavioral Pain Scale (0-10)</div>
                <p style={{ fontSize: '12px', color: '#666', marginBottom: '10px' }}>Score each category 0-2. Total = sum of all categories.</p>

                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_flaccFace">Face</label>
                    <select className={styles.select} id="q24_flaccFace" {...register('q24_flaccFace')}>
                      <option value="">Select...</option>
                      <option value="0">0 - No particular expression or smile</option>
                      <option value="1">1 - Occasional grimace/frown, withdrawn</option>
                      <option value="2">2 - Frequent quivering chin, clenched jaw</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_flaccLegs">Legs</label>
                    <select className={styles.select} id="q24_flaccLegs" {...register('q24_flaccLegs')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Normal position or relaxed</option>
                      <option value="1">1 - Uneasy, restless, tense</option>
                      <option value="2">2 - Kicking, or legs drawn up</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_flaccActivity">Activity</label>
                    <select className={styles.select} id="q24_flaccActivity" {...register('q24_flaccActivity')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Lying quietly, moves easily</option>
                      <option value="1">1 - Squirming, shifting, tense</option>
                      <option value="2">2 - Arched, rigid, or jerking</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_flaccCry">Cry</label>
                    <select className={styles.select} id="q24_flaccCry" {...register('q24_flaccCry')}>
                      <option value="">Select...</option>
                      <option value="0">0 - No cry (awake or asleep)</option>
                      <option value="1">1 - Moans or whimpers, occasional</option>
                      <option value="2">2 - Crying steadily, screams or sobs</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_flaccConsolability">Consolability</label>
                    <select className={styles.select} id="q24_flaccConsolability" {...register('q24_flaccConsolability')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Content, relaxed</option>
                      <option value="1">1 - Reassured by touching/hugging/talking</option>
                      <option value="2">2 - Difficult to console or comfort</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_painScore">FLACC Total Score (auto-sum or enter)</label>
                    <input
                      className={styles.input}
                      type="number"
                      id="q24_painScoreFlacc"
                      {...register('q24_painScore', {
                        validate: rangeValidator(0, 10, 'Must be 0–10'),
                      })}
                      min="0"
                      max="10"
                      placeholder="0-10"
                    />
                    <FieldError name="q24_painScore" errors={errors} />
                  </div>
                </div>
              </div>
            )}

            {/* NIPS Scale */}
            {painScale === 'NIPS' && (
              <div style={{ background: '#f9f9f9', padding: '12px', borderRadius: '4px', marginBottom: '12px', borderLeft: '3px solid #8e44ad' }}>
                <div className={styles.subsec} style={{ color: '#8e44ad' }}>Neonatal/Infant Pain Scale - NIPS (0-7)</div>
                <p style={{ fontSize: '12px', color: '#666', marginBottom: '10px' }}>Score each category. Cry is 0-2, all others are 0-1. Total = sum.</p>

                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsFacial">Facial Expression</label>
                    <select className={styles.select} id="q24_nipsFacial" {...register('q24_nipsFacial')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Relaxed muscles, restful face</option>
                      <option value="1">1 - Grimace, tight facial muscles, furrowed brow</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsCry">Cry</label>
                    <select className={styles.select} id="q24_nipsCry" {...register('q24_nipsCry')}>
                      <option value="">Select...</option>
                      <option value="0">0 - No cry, quiet</option>
                      <option value="1">1 - Whimper, mild moaning, intermittent</option>
                      <option value="2">2 - Vigorous cry, loud, shrill, continuous</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsBreathing">Breathing Patterns</label>
                    <select className={styles.select} id="q24_nipsBreathing" {...register('q24_nipsBreathing')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Relaxed, usual pattern</option>
                      <option value="1">1 - Change in breathing, irregular, faster</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsArms">Arms</label>
                    <select className={styles.select} id="q24_nipsArms" {...register('q24_nipsArms')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Relaxed, no rigidity</option>
                      <option value="1">1 - Flexed / Extended</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsLegs">Legs</label>
                    <select className={styles.select} id="q24_nipsLegs" {...register('q24_nipsLegs')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Relaxed</option>
                      <option value="1">1 - Flexed / Extended</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_nipsArousal">State of Arousal</label>
                    <select className={styles.select} id="q24_nipsArousal" {...register('q24_nipsArousal')}>
                      <option value="">Select...</option>
                      <option value="0">0 - Sleeping / Awake, quiet</option>
                      <option value="1">1 - Fussy, restless</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q24_painScoreNips">NIPS Total Score (0-7)</label>
                    <input
                      className={styles.input}
                      type="number"
                      id="q24_painScoreNips"
                      {...register('q24_painScore', {
                        validate: rangeValidator(0, 7, 'Must be 0–7'),
                      })}
                      min="0"
                      max="7"
                      placeholder="0-7"
                    />
                    <FieldError name="q24_painScore" errors={errors} />
                  </div>
                  <div className={styles.f}>
                    <p style={{ fontSize: '11px', color: '#666', marginTop: '20px' }}>
                      0-2 = No/minimal pain &nbsp;|&nbsp; 3-4 = Moderate pain &nbsp;|&nbsp; 5-7 = Severe pain
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Verbal Scale */}
            {painScale === 'Verbal' && (
              <div style={{ background: '#f9f9f9', padding: '12px', borderRadius: '4px', marginBottom: '12px', borderLeft: '3px solid #27ae60' }}>
                <div className={styles.subsec} style={{ color: '#27ae60' }}>Verbal Pain Description</div>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q24_painScore" value="None" /> None</label>
                  <label><DeselectableRadio name="q24_painScore" value="Mild" /> Mild</label>
                  <label><DeselectableRadio name="q24_painScore" value="Moderate" /> Moderate</label>
                  <label><DeselectableRadio name="q24_painScore" value="Severe" /> Severe</label>
                </div>
              </div>
            )}

            {/* Common fields for all scales (except N/A) */}
            {painScale !== 'N/A' && (
              <>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label}>Verbal Complaints?</label>
                    <div className={styles.radioRow}>
                      <label>
                        <DeselectableRadio name="q24_verbalComplaints" value="Yes" />
                        Yes
                      </label>
                      <label>
                        <DeselectableRadio name="q24_verbalComplaints" value="No" />
                        No
                      </label>
                    </div>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label}>Non-verbal Cues?</label>
                    <div className={styles.radioRow}>
                      <label>
                        <DeselectableRadio name="q24_nonverbalCues" value="Yes" />
                        Yes
                      </label>
                      <label>
                        <DeselectableRadio name="q24_nonverbalCues" value="No" />
                        No
                      </label>
                    </div>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q25_painLocation">Pain Location</label>
                    <input
                      className={styles.input}
                      type="text"
                      id="q25_painLocation"
                      {...register('q25_painLocation')}
                      placeholder="e.g., lower back, knee"
                    />
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f} style={{ flex: '1 1 100%' }}>
                    <label className={styles.label} htmlFor="q26_painDescription">Pain Description / Characteristics</label>
                    <textarea
                      className={styles.textarea}
                      id="q26_painDescription"
                      {...register('q26_painDescription')}
                      rows={3}
                      placeholder="Sharp, dull, throbbing, etc..."
                    />
                  </div>
                </div>
              </>
            )}

            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q26_painNotes">Pain Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q26_painNotes"
                  {...register('q26_painNotes')}
                  rows={2}
                  placeholder="Additional pain observations..."
                />
              </div>
          </div>
        </div>
      </div>

      {/* Safety Checklist */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>SAFETY CHECKLIST</span>
        <p style={{ fontSize: '0.85rem', color: '#666', margin: '0 0 0.5rem 0' }}>(Select all that apply)</p>

        {!isEditMode && <ServicePlanReviewPanel patientId={hcpPatientId} setValue={setValue} />}
        {!isEditMode && <HealthcarePlansPanel patientId={hcpPatientId} setValue={setValue} />}

        <div className={styles.checkRow}>
          <label title={hcpPending ? 'Review the plans above first' : undefined} style={hcpPending ? { opacity: 0.6 } : undefined}>
            <input type="checkbox" name="q27_safetyChecklist" value={CARE_PLAN_REVIEWED_VALUE} disabled={hcpPending} ref={carePlanReviewedRef} />
            Care plan reviewed at start of shift
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Emergency action plan reviewed" />
            Emergency action plan reviewed
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Seizure precautions in place per care plan" />
            Seizure precautions in place per care plan
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Emergency contacts verified and accessible" />
            Emergency contacts verified and accessible
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Physician orders reviewed" />
            Physician orders reviewed
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Medications verified against MAR" />
            Medications verified against MAR
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Padded side rails up" />
            Padded side rails up
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Environment cleared of hazards" />
            Environment cleared of hazards
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Suction equipment at bedside and functional" />
            Suction equipment at bedside and functional
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Oxygen equipment at bedside and functional" />
            Oxygen equipment at bedside and functional
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Fall precautions in place" />
            Fall precautions in place
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Hourly safety checks performed" />
            Hourly safety checks performed
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Home environment assessed for safety hazards" />
            Home environment assessed for safety hazards
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Medical equipment checked and functioning" />
            Medical equipment checked and functioning
          </label>
          <label>
            <input type="checkbox" name="q27_safetyChecklist" value="Infection control / hand hygiene maintained" />
            Infection control / hand hygiene maintained
          </label>
        </div>

        <div className={styles.row}>
          <div className={styles.f}>
            <label className={styles.label} htmlFor="q27_safetyOther">Other</label>
            <input
              className={styles.input}
              type="text"
              id="q27_safetyOther"
              {...register('q27_safetyOther')}
              placeholder="Specify..."
            />
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.f}>
            <label className={styles.label}>Falls / Injuries this shift?</label>
            <div className={styles.radioRow}>
              <label>
                <DeselectableRadio name="q27_fallsInjuries" value="Yes" />
                Yes
              </label>
              <label>
                <DeselectableRadio name="q27_fallsInjuries" value="No" />
                No
              </label>
            </div>
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.f} style={{ flex: '1 1 100%' }}>
            <label className={styles.label} htmlFor="q27_safetyNotes">Safety Notes</label>
            <textarea
              className={styles.textarea}
              id="q27_safetyNotes"
              {...register('q27_safetyNotes')}
              rows={2}
            />
          </div>
        </div>
      </div>

      {/* System Assessments — LPN/RN only */}
      <div style={{ position: 'relative' }}>
        {!showSystemAssessments && (
          <div style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(255,255,255,0.75)',
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '4px',
          }}>
            <div style={{
              background: '#f0f4f8',
              border: '1px solid #d0d9e3',
              borderRadius: '8px',
              padding: '12px 24px',
              textAlign: 'center',
              boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
            }}>
              <span style={{ fontSize: '14px', color: '#555', fontWeight: 600 }}>
                System Assessments — available for LPN, RN credentials
              </span>
            </div>
          </div>
        )}
      <div className={styles.section} style={!showSystemAssessments ? { opacity: 0.35, pointerEvents: 'none' } : undefined}>
        <span className={styles.sectionLabel}>SYSTEM ASSESSMENTS</span>

        {/* Neurological */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('neuro')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.neuro ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Neurological</div>
        </div>
        <div style={{ display: expandedSections.neuro ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q30_neuroStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q30_neuroStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q30_neuroBaseline">Baseline Neurological Status</label>
                <select className={styles.select} id="q30_neuroBaseline" {...register('q30_neuroBaseline')}>
                  <option value="">Select...</option>
                  <option value="Alert and oriented">Alert and oriented</option>
                  <option value="Alert responsive to stimuli">Alert responsive to stimuli</option>
                  <option value="Lethargic but arousable">Lethargic but arousable</option>
                  <option value="Responds to verbal stimuli only">Responds to verbal stimuli only</option>
                  <option value="Responds to painful stimuli only">Responds to painful stimuli only</option>
                  <option value="Unresponsive">Unresponsive</option>
                  <option value="Agitated / Combative">Agitated / Combative</option>
                  <option value="Confused / Disoriented">Confused / Disoriented</option>
                  <option value="Non-verbal baseline">Non-verbal baseline</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            {/* Seizure log: the Yes/No attestation plus one block per seizure.
                Replaces the single-seizure block (legacy q30_seizureOnset /
                q30_seizureEnd / q30_seizureDuration / q30_seizureDescription /
                q30_postIctal stay readable on old notes; new notes write
                q69_seizure{n}_* and a seizureEvents record per seizure). */}
            <SeizureLogSection register={register} watch={watch} setValue={setValue} required={!!clientHasSeizureDisorder} entriesRequired={!isEditMode} />
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q30_neuroNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q30_neuroNotes"
                  {...register('q30_neuroNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Cardiovascular */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('cardio')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.cardio ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Cardiovascular</div>
        </div>
        <div style={{ display: expandedSections.cardio ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q31_cardioStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q31_cardioStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q31_heartRhythm">Heart Rhythm</label>
                <select className={styles.select} id="q31_heartRhythm" {...register('q31_heartRhythm')}>
                  <option value="">Select...</option>
                  <option value="Regular">Regular</option>
                  <option value="Irregular">Irregular</option>
                  <option value="Regularly irregular">Regularly irregular</option>
                  <option value="Irregularly irregular">Irregularly irregular</option>
                  <option value="Tachycardic">Tachycardic</option>
                  <option value="Bradycardic">Bradycardic</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q31_peripheralPulses">Peripheral Pulses</label>
                <select className={styles.select} id="q31_peripheralPulses" {...register('q31_peripheralPulses')}>
                  <option value="">Select...</option>
                  <option value="2+ bilaterally (WNL)">2+ bilaterally (WNL)</option>
                  <option value="1+ bilaterally (weak)">1+ bilaterally (weak)</option>
                  <option value="3+ bilaterally (bounding)">3+ bilaterally (bounding)</option>
                  <option value="Diminished left">Diminished left</option>
                  <option value="Diminished right">Diminished right</option>
                  <option value="Absent left">Absent left</option>
                  <option value="Absent right">Absent right</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q31_edema">Edema</label>
                <select className={styles.select} id="q31_edema" {...register('q31_edema')}>
                  <option value="">Select...</option>
                  <option value="None">None</option>
                  <option value="1+ pitting bilateral ankles">1+ pitting bilateral ankles</option>
                  <option value="2+ pitting bilateral ankles">2+ pitting bilateral ankles</option>
                  <option value="3+ pitting bilateral lower extremities">3+ pitting bilateral lower extremities</option>
                  <option value="4+ pitting generalized">4+ pitting generalized</option>
                  <option value="Non-pitting bilateral ankles">Non-pitting bilateral ankles</option>
                  <option value="Unilateral left">Unilateral left</option>
                  <option value="Unilateral right">Unilateral right</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q31_capillaryRefill">Capillary Refill</label>
                <select className={styles.select} id="q31_capillaryRefill" {...register('q31_capillaryRefill')}>
                  <option value="">Select...</option>
                  <option value="<2 seconds (WNL)">&lt;2 seconds (WNL)</option>
                  <option value="2-3 seconds (slightly delayed)">2-3 seconds (slightly delayed)</option>
                  <option value="3-4 seconds (delayed)">3-4 seconds (delayed)</option>
                  <option value=">4 seconds (severely delayed)">&gt;4 seconds (severely delayed)</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q31_cardioNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q31_cardioNotes"
                  {...register('q31_cardioNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Respiratory */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('respiratory')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.respiratory ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Respiratory</div>
        </div>
        <div style={{ display: expandedSections.respiratory ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q32_respStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q32_respStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q32_breathSounds">Breath Sounds</label>
                <select className={styles.select} id="q32_breathSounds" {...register('q32_breathSounds')}>
                  <option value="">Select...</option>
                  <option value="Clear bilaterally">Clear bilaterally</option>
                  <option value="Diminished bilateral bases">Diminished bilateral bases</option>
                  <option value="Diminished left">Diminished left</option>
                  <option value="Diminished right">Diminished right</option>
                  <option value="Wheezing">Wheezing</option>
                  <option value="Crackles / Rales">Crackles / Rales</option>
                  <option value="Rhonchi">Rhonchi</option>
                  <option value="Stridor">Stridor</option>
                  <option value="Absent">Absent</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q32_workOfBreathing">Work of Breathing</label>
                <select className={styles.select} id="q32_workOfBreathing" {...register('q32_workOfBreathing')}>
                  <option value="">Select...</option>
                  <option value="No distress / WNL">No distress / WNL</option>
                  <option value="Mild distress">Mild distress</option>
                  <option value="Moderate distress">Moderate distress</option>
                  <option value="Severe distress">Severe distress</option>
                  <option value="Nasal flaring">Nasal flaring</option>
                  <option value="Intercostal retractions">Intercostal retractions</option>
                  <option value="Subcostal retractions">Subcostal retractions</option>
                  <option value="Accessory muscle use">Accessory muscle use</option>
                  <option value="Grunting">Grunting</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Cough</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q32_cough" value="Present" />
                    Present
                  </label>
                  <label>
                    <DeselectableRadio name="q32_cough" value="Absent" />
                    Absent
                  </label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label}>Supplemental O2</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q32_supplementalO2" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q32_supplementalO2" value="No" />
                    No
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q32_respNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q32_respNotes"
                  {...register('q32_respNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Gastrointestinal */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('gi')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.gi ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Gastrointestinal (Incl. Feeding Tube)</div>
        </div>
        <div style={{ display: expandedSections.gi ? 'block' : 'none' }}>
            {clientHasFeedingTube && (
              <div
                style={{
                  background: '#eef4fb',
                  border: '1px solid #c8def5',
                  borderRadius: 6,
                  padding: '10px 12px',
                  margin: '8px 0 12px',
                  fontSize: 13,
                  color: '#1a3a5c',
                  fontWeight: 600,
                }}
              >
                This client has a feeding tube — remember to document tube care and feedings in the Feeding Tube section below.
              </div>
            )}
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q33_giStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q33_giStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q33_abdomen">Abdomen</label>
                <select className={styles.select} id="q33_abdomen" {...register('q33_abdomen')}>
                  <option value="">Select...</option>
                  <option value="Soft non-tender non-distended">Soft non-tender non-distended</option>
                  <option value="Soft tender">Soft tender</option>
                  <option value="Distended non-tender">Distended non-tender</option>
                  <option value="Distended tender">Distended tender</option>
                  <option value="Firm non-tender">Firm non-tender</option>
                  <option value="Firm tender">Firm tender</option>
                  <option value="Rigid">Rigid</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q33_bowelSounds">Bowel Sounds</label>
                <select className={styles.select} id="q33_bowelSounds" {...register('q33_bowelSounds')}>
                  <option value="">Select...</option>
                  <option value="Present x4 quadrants (WNL)">Present x4 quadrants (WNL)</option>
                  <option value="Hypoactive">Hypoactive</option>
                  <option value="Hyperactive">Hyperactive</option>
                  <option value="Absent">Absent</option>
                  <option value="High-pitched / tinkling">High-pitched / tinkling</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>BM this shift?</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q33_bmThisShift" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q33_bmThisShift" value="No" />
                    No
                  </label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q33_stoolCharacter">Stool Character</label>
                <select className={styles.select} id="q33_stoolCharacter" {...register('q33_stoolCharacter')}>
                  <option value="">Select...</option>
                  <option value="Brown formed (WNL)">Brown formed (WNL)</option>
                  <option value="Loose / soft">Loose / soft</option>
                  <option value="Watery / diarrhea">Watery / diarrhea</option>
                  <option value="Hard / constipated">Hard / constipated</option>
                  <option value="Black / tarry">Black / tarry</option>
                  <option value="Bloody">Bloody</option>
                  <option value="Mucousy">Mucousy</option>
                  <option value="Clay / pale colored">Clay / pale colored</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Nausea/Vomiting</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q33_nauseaVomiting" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q33_nauseaVomiting" value="No" />
                    No
                  </label>
                </div>
              </div>
            </div>

            {/* Feeding Tube subsection — assessment plus (when present) the
                care & feeding tasks performed this shift. Field names keep the
                historical q33_gtube* prefix so older notes render unchanged. */}
            <div className={styles.subsec}>Feeding Tube (G-Tube / GJ / J / NG)</div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Feeding Tube Present?</label>
                <div className={styles.radioRow} id="q33_gtubePresentRow">
                  <label>
                    <DeselectableRadio name="q33_gtubePresent" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q33_gtubePresent" value="No" />
                    No
                  </label>
                  <label>
                    <DeselectableRadio name="q33_gtubePresent" value="N/A" />
                    N/A
                  </label>
                </div>
                <p style={{ fontSize: '12px', color: '#888', marginTop: '4px', fontStyle: 'italic' }}>
                  Select &quot;Yes&quot; to chart tube care and feedings for this shift.
                </p>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q33_gtubeSiteAppearance">Insertion Site Appearance {feedingTubePresent && '*'}</label>
                <select
                  className={styles.select}
                  id="q33_gtubeSiteAppearance"
                  {...register('q33_gtubeSiteAppearance')}
                  required={feedingTubePresent}
                  style={feedingTubePresent && isBlank('q33_gtubeSiteAppearance') ? tubeReqStyle : undefined}
                >
                  <option value="">Select...</option>
                  <option value="WNL — Clean dry intact">WNL — Clean dry intact</option>
                  <option value="Redness / Irritation">Redness / Irritation</option>
                  <option value="Drainage present">Drainage present</option>
                  <option value="Granulation tissue">Granulation tissue</option>
                  <option value="Bleeding">Bleeding</option>
                  <option value="Signs of infection">Signs of infection</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q33_gtubeSiteNotes">Insertion Site Notes</label>
                <textarea className={styles.textarea} id="q33_gtubeSiteNotes" {...register('q33_gtubeSiteNotes')} rows={2} />
              </div>
            </div>

            {feedingTubePresent && (
              <>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_tubeType">Tube Type *</label>
                    <select
                      className={styles.select}
                      id="q33_tubeType"
                      {...register('q33_tubeType')}
                      required
                      style={isBlank('q33_tubeType') ? tubeReqStyle : undefined}
                    >
                      <option value="">Select...</option>
                      <option value="G-tube (PEG)">G-tube (PEG)</option>
                      <option value="G-tube low-profile button (MIC-KEY / Mini)">G-tube low-profile button (MIC-KEY / Mini)</option>
                      <option value="GJ-tube">GJ-tube</option>
                      <option value="J-tube">J-tube</option>
                      <option value="NG-tube">NG-tube</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>

                <div className={styles.subsec}>Tube Care Performed This Shift</div>
                <div className={styles.checkRow}>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Site cleaned and dried" />
                    Site cleaned and dried
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Dressing / split gauze changed" />
                    Dressing / split gauze changed
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Securement / external length checked" />
                    Securement / external length checked
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Tube rotated (G-tube only — never GJ/J)" />
                    Tube rotated (G-tube only — never GJ/J)
                  </label>
                </div>
                <div className={styles.checkRow}>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Tube flushed with water" />
                    Tube flushed with water
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Medications given via tube" />
                    Medications given via tube
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Tube vented / burped" />
                    Tube vented / burped
                  </label>
                  <label>
                    <input type="checkbox" name="q33_tubeCare" value="Emergency kit / spare tube verified" />
                    Emergency kit / spare tube verified
                  </label>
                </div>

                <div className={styles.subsec}>Tube Feeding This Shift</div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label}>Feeding Given? *</label>
                    <div
                      className={styles.radioRow}
                      id="q33_feedingGivenRow"
                      style={!radioState['q33_feedingGiven'] ? tubeReqRadioStyle : undefined}
                    >
                      <label>
                        <DeselectableRadio name="q33_feedingGiven" value="Yes" />
                        Yes
                      </label>
                      <label>
                        <DeselectableRadio name="q33_feedingGiven" value="No" />
                        No
                      </label>
                    </div>
                    <p style={{ fontSize: '12px', color: '#888', marginTop: '4px', fontStyle: 'italic' }}>
                      Answer even if no feeding — &quot;No&quot; documents a no-feed shift.
                    </p>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_feedingMethod">Feeding Method {feedingGivenYes && '*'}</label>
                    <select
                      className={styles.select}
                      id="q33_feedingMethod"
                      {...register('q33_feedingMethod')}
                      required={feedingGivenYes}
                      style={feedingGivenYes && isBlank('q33_feedingMethod') ? tubeReqStyle : undefined}
                    >
                      <option value="">Select...</option>
                      <option value="Continuous (pump)">Continuous (pump)</option>
                      <option value="Bolus (syringe)">Bolus (syringe)</option>
                      <option value="Gravity">Gravity</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_formula">Formula / Feed</label>
                    <input
                      className={styles.input}
                      type="text"
                      id="q33_formula"
                      {...register('q33_formula')}
                      placeholder="e.g. PediaSure 1.0, breast milk"
                    />
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_feedVolume">Volume / Rate {feedingGivenYes && '*'}</label>
                    {/* Tap-to-pick instead of free typing (nurse hand-holding).
                        Common bolus volumes and pump rates; anything unusual
                        goes to "Other" + the notes box. */}
                    <select
                      className={styles.select}
                      id="q33_feedVolume"
                      {...register('q33_feedVolume')}
                      required={feedingGivenYes}
                      style={feedingGivenYes && isBlank('q33_feedVolume') ? tubeReqStyle : undefined}
                    >
                      <option value="">Select...</option>
                      <optgroup label="Bolus / gravity volume">
                        <option value="30 mL">30 mL</option>
                        <option value="60 mL">60 mL</option>
                        <option value="90 mL">90 mL</option>
                        <option value="120 mL">120 mL</option>
                        <option value="150 mL">150 mL</option>
                        <option value="180 mL">180 mL</option>
                        <option value="210 mL">210 mL</option>
                        <option value="240 mL">240 mL</option>
                        <option value="300 mL">300 mL</option>
                        <option value="360 mL">360 mL</option>
                        <option value="480 mL">480 mL</option>
                      </optgroup>
                      <optgroup label="Continuous rate">
                        <option value="10 mL/hr">10 mL/hr</option>
                        <option value="15 mL/hr">15 mL/hr</option>
                        <option value="20 mL/hr">20 mL/hr</option>
                        <option value="25 mL/hr">25 mL/hr</option>
                        <option value="30 mL/hr">30 mL/hr</option>
                        <option value="35 mL/hr">35 mL/hr</option>
                        <option value="40 mL/hr">40 mL/hr</option>
                        <option value="45 mL/hr">45 mL/hr</option>
                        <option value="50 mL/hr">50 mL/hr</option>
                        <option value="60 mL/hr">60 mL/hr</option>
                        <option value="75 mL/hr">75 mL/hr</option>
                        <option value="90 mL/hr">90 mL/hr</option>
                        <option value="100 mL/hr">100 mL/hr</option>
                        <option value="120 mL/hr">120 mL/hr</option>
                      </optgroup>
                      <option value="Other (see notes)">Other (see notes)</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_flushVolume">Water Flush (mL)</label>
                    <select className={styles.select} id="q33_flushVolume" {...register('q33_flushVolume')}>
                      <option value="">Select...</option>
                      <option value="5 mL">5 mL</option>
                      <option value="10 mL">10 mL</option>
                      <option value="15 mL">15 mL</option>
                      <option value="20 mL">20 mL</option>
                      <option value="30 mL">30 mL</option>
                      <option value="40 mL">40 mL</option>
                      <option value="50 mL">50 mL</option>
                      <option value="60 mL">60 mL</option>
                      <option value="No flush this shift">No flush this shift</option>
                      <option value="Other (see notes)">Other (see notes)</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f}>
                    <label className={styles.label}>HOB Elevated ≥30° During/After Feeding? {feedingGivenYes && '*'}</label>
                    <div
                      className={styles.radioRow}
                      id="q33_hobElevatedRow"
                      style={feedingGivenYes && !radioState['q33_hobElevated'] ? tubeReqRadioStyle : undefined}
                    >
                      <label>
                        <DeselectableRadio name="q33_hobElevated" value="Yes" />
                        Yes
                      </label>
                      <label>
                        <DeselectableRadio name="q33_hobElevated" value="No" />
                        No
                      </label>
                      <label>
                        <DeselectableRadio name="q33_hobElevated" value="N/A" />
                        N/A
                      </label>
                    </div>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_residualVolume">Gastric Residual (if ordered)</label>
                    <select className={styles.select} id="q33_residualVolume" {...register('q33_residualVolume')}>
                      <option value="">Select...</option>
                      <option value="Not ordered / not checked">Not ordered / not checked</option>
                      <option value="N/A — J-tube (never checked)">N/A — J-tube (never checked)</option>
                      <option value="None / minimal">None / minimal</option>
                      <option value="Under 10 mL">Under 10 mL</option>
                      <option value="10–25 mL">10–25 mL</option>
                      <option value="26–50 mL">26–50 mL</option>
                      <option value="51–100 mL">51–100 mL</option>
                      <option value="Over 100 mL (per orders — notify if required)">Over 100 mL (per orders — notify if required)</option>
                    </select>
                  </div>
                  <div className={styles.f}>
                    <label className={styles.label} htmlFor="q33_feedTolerance">Feeding Tolerance</label>
                    <select className={styles.select} id="q33_feedTolerance" {...register('q33_feedTolerance')}>
                      <option value="">Select...</option>
                      <option value="Tolerated well">Tolerated well</option>
                      <option value="Vomiting / retching">Vomiting / retching</option>
                      <option value="Abdominal distension">Abdominal distension</option>
                      <option value="Coughing / gagging">Coughing / gagging</option>
                      <option value="Loose stools / intolerance">Loose stools / intolerance</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
                <div className={styles.row}>
                  <div className={styles.f} style={{ flex: '1 1 100%' }}>
                    <label className={styles.label} htmlFor="q33_tubeFeedingNotes">Tube Care / Feeding Notes</label>
                    <textarea
                      className={styles.textarea}
                      id="q33_tubeFeedingNotes"
                      {...register('q33_tubeFeedingNotes')}
                      rows={2}
                      placeholder="Feeding schedule details, site care specifics, tolerance concerns..."
                    />
                  </div>
                </div>
              </>
            )}

            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q33_giNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q33_giNotes"
                  {...register('q33_giNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Genitourinary */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('gu')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.gu ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Genitourinary</div>
        </div>
        <div style={{ display: expandedSections.gu ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q34_guStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q34_guStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q34_urinaryOutput">Urinary Output</label>
                <select className={styles.select} id="q34_urinaryOutput" {...register('q34_urinaryOutput')}>
                  <option value="">Select...</option>
                  <option value="Adequate (WNL)">Adequate (WNL)</option>
                  <option value="Decreased">Decreased</option>
                  <option value="Increased / polyuria">Increased / polyuria</option>
                  <option value="Absent / no output">Absent / no output</option>
                  <option value="Incontinent">Incontinent</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q34_urineCharacter">Urine Character</label>
                <select className={styles.select} id="q34_urineCharacter" {...register('q34_urineCharacter')}>
                  <option value="">Select...</option>
                  <option value="Clear yellow (WNL)">Clear yellow (WNL)</option>
                  <option value="Pale / dilute">Pale / dilute</option>
                  <option value="Dark yellow / concentrated">Dark yellow / concentrated</option>
                  <option value="Amber / tea-colored">Amber / tea-colored</option>
                  <option value="Cloudy">Cloudy</option>
                  <option value="Bloody / hematuria">Bloody / hematuria</option>
                  <option value="Foul-smelling">Foul-smelling</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Catheter Present?</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q34_catheterPresent" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q34_catheterPresent" value="No" />
                    No
                  </label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label}>Urinary Complaints</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q34_urinaryComplaints" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q34_urinaryComplaints" value="No" />
                    No
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Catheter Care Provided?</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q34_catheterCareProvided" value="Yes" />
                    Yes
                  </label>
                  <label>
                    <DeselectableRadio name="q34_catheterCareProvided" value="No" />
                    No
                  </label>
                  <label>
                    <DeselectableRadio name="q34_catheterCareProvided" value="N/A" />
                    N/A
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.checkRow}>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Pericare performed" />
                Pericare performed
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Site clean dry intact" />
                Site clean dry intact
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Tubing secured" />
                Tubing secured
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Bag emptied and measured" />
                Bag emptied and measured
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Bag below bladder level" />
                Bag below bladder level
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="No kinks in tubing" />
                No kinks in tubing
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Signs of infection noted" />
                Signs of infection noted
              </label>
              <label>
                <input type="checkbox" name="q34_catheterCare" value="Catheter repositioned" />
                Catheter repositioned
              </label>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q34_guNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q34_guNotes"
                  {...register('q34_guNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Reproductive */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('reproductive')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.reproductive ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Reproductive</div>
        </div>
        <div style={{ display: expandedSections.reproductive ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q35_reproStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q35_reproStatus" value="Abnormal" />
                    Abnormal
                  </label>
                  <label>
                    <DeselectableRadio name="q35_reproStatus" value="N/A" />
                    N/A
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q35_discharge">Discharge</label>
                <input className={styles.input} type="text" id="q35_discharge" {...register('q35_discharge')} />
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q35_menstrualCycle">Menstrual Cycle</label>
                <input className={styles.input} type="text" id="q35_menstrualCycle" {...register('q35_menstrualCycle')} />
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q35_reproNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q35_reproNotes"
                  {...register('q35_reproNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Skin / Integumentary */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('skin')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.skin ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Skin / Integumentary</div>
        </div>
        <div style={{ display: expandedSections.skin ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q36_skinStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q36_skinStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q36_skinColorTone">Color/Tone</label>
                <select className={styles.select} id="q36_skinColorTone" {...register('q36_skinColorTone')}>
                  <option value="">Select...</option>
                  <option value="Normal for ethnicity">Normal for ethnicity</option>
                  <option value="Pale">Pale</option>
                  <option value="Flushed / Ruddy">Flushed / Ruddy</option>
                  <option value="Jaundiced (yellowish)">Jaundiced (yellowish)</option>
                  <option value="Cyanotic (bluish)">Cyanotic (bluish)</option>
                  <option value="Mottled">Mottled</option>
                  <option value="Ashen / Gray">Ashen / Gray</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q36_turgor">Turgor</label>
                <select className={styles.select} id="q36_turgor" {...register('q36_turgor')}>
                  <option value="">Select...</option>
                  <option value="Good (WNL)">Good (WNL)</option>
                  <option value="Slightly decreased">Slightly decreased</option>
                  <option value="Poor / tenting">Poor / tenting</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div className={styles.checkRow}>
              <label><strong style={{ fontSize: '0.85rem' }}>Temperature:</strong></label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Warm" />
                Warm
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Cool" />
                Cool
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Cold" />
                Cold
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Hot / febrile" />
                Hot / febrile
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Diaphoretic" />
                Diaphoretic
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Clammy" />
                Clammy
              </label>
              <label>
                <input type="checkbox" name="q36_skinTemp" value="Dry" />
                Dry
              </label>
            </div>
            <div className={styles.checkRow}>
              <label><strong style={{ fontSize: '0.85rem' }}>Wound/Breakdown:</strong></label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="Pressure injury" />
                Pressure injury
              </label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="Wound/incision" />
                Wound/incision
              </label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="Rash" />
                Rash
              </label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="Bruising" />
                Bruising
              </label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="Redness" />
                Redness
              </label>
              <label>
                <input type="checkbox" name="q36_woundBreakdown" value="None" />
                None
              </label>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q36_skinNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q36_skinNotes"
                  {...register('q36_skinNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Behavioral */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('behavioral')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.behavioral ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Behavioral</div>
        </div>
        <div style={{ display: expandedSections.behavioral ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label>
                    <DeselectableRadio name="q37_behaveStatus" value="WNL" />
                    WNL
                  </label>
                  <label>
                    <DeselectableRadio name="q37_behaveStatus" value="Abnormal" />
                    Abnormal
                  </label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q37_moodAffect">Mood/Affect</label>
                <input className={styles.input} type="text" id="q37_moodAffect" {...register('q37_moodAffect')} />
              </div>
            </div>
            <div className={styles.checkRow}>
              <label><strong style={{ fontSize: '0.85rem' }}>Behavior Concerns:</strong></label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="Aggression" />
                Aggression
              </label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="Self-injurious behavior" />
                Self-injurious behavior
              </label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="Elopement risk" />
                Elopement risk
              </label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="Refusal of care" />
                Refusal of care
              </label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="Verbal outbursts" />
                Verbal outbursts
              </label>
              <label>
                <input type="checkbox" name="q37_behaviorConcerns" value="None" />
                None
              </label>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q37_deescalation">De-escalation Interventions Used</label>
                <textarea className={styles.textarea} id="q37_deescalation" {...register('q37_deescalation')} rows={2} />
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q37_behaveNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q37_behaveNotes"
                  {...register('q37_behaveNotes')}
                  rows={2}
                />
              </div>
          </div>
        </div>

        {/* Endocrine (Diabetes Management) */}
        <div
          className={styles.collapsibleHeader}
          onClick={() => toggleSection('endocrine')}
        >
          <span className={styles.toggleArrow}>
            {expandedSections.endocrine ? '▼' : '▶'}
          </span>
          <div className={styles.subsec} style={{ borderBottom: 'none', marginBottom: 0 }}>Endocrine (Diabetes Management)</div>
        </div>
        <div style={{ display: expandedSections.endocrine ? 'block' : 'none' }}>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Status</label>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q38_endocrineStatus" value="WNL" /> WNL</label>
                  <label><DeselectableRadio name="q38_endocrineStatus" value="Abnormal" /> Abnormal</label>
                  <label><DeselectableRadio name="q38_endocrineStatus" value="N/A" /> N/A</label>
                </div>
              </div>
            </div>

            <div className={styles.subsec}>Blood Glucose Monitoring</div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_preMealBG">Pre-meal BG (mg/dL)</label>
                <input
                  className={styles.input}
                  type="number"
                  id="q38_preMealBG"
                  {...register('q38_preMealBG', {
                    validate: rangeValidator(20, 800, 'Must be 20–800 mg/dL'),
                  })}
                  min="0"
                  placeholder="mg/dL"
                />
                <FieldError name="q38_preMealBG" errors={errors} />
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_postMealBG">Post-meal BG (mg/dL)</label>
                <input
                  className={styles.input}
                  type="number"
                  id="q38_postMealBG"
                  {...register('q38_postMealBG', {
                    validate: rangeValidator(20, 800, 'Must be 20–800 mg/dL'),
                  })}
                  min="0"
                  placeholder="mg/dL"
                />
                <FieldError name="q38_postMealBG" errors={errors} />
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_bgTime">BG Monitoring Time</label>
                <input
                  className={styles.input}
                  type="time"
                  id="q38_bgTime"
                  {...register('q38_bgTime')}
                />
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>BG Within Target Range?</label>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q38_bgInRange" value="Yes" /> Yes</label>
                  <label><DeselectableRadio name="q38_bgInRange" value="No" /> No</label>
                </div>
              </div>
            </div>

            <div className={styles.subsec}>Insulin / Diabetes Medication</div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Insulin Administered?</label>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q38_insulinAdmin" value="Yes" /> Yes</label>
                  <label><DeselectableRadio name="q38_insulinAdmin" value="No" /> No</label>
                  <label><DeselectableRadio name="q38_insulinAdmin" value="N/A" /> N/A</label>
                </div>
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_insulinType">Insulin Type</label>
                <select className={styles.select} id="q38_insulinType" {...register('q38_insulinType')}>
                  <option value="">Select...</option>
                  <option value="Rapid-acting (Humalog/Novolog)">Rapid-acting (Humalog/Novolog)</option>
                  <option value="Short-acting (Regular)">Short-acting (Regular)</option>
                  <option value="Intermediate (NPH)">Intermediate (NPH)</option>
                  <option value="Long-acting (Lantus/Levemir)">Long-acting (Lantus/Levemir)</option>
                  <option value="Mixed">Mixed</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_insulinDose">Dose (units)</label>
                <input
                  className={styles.input}
                  type="number"
                  id="q38_insulinDose"
                  {...register('q38_insulinDose', {
                    validate: rangeValidator(0, 500, 'Must be 0–500 units'),
                  })}
                  min="0"
                  step="0.5"
                  placeholder="Units"
                />
                <FieldError name="q38_insulinDose" errors={errors} />
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_insulinRoute">Route</label>
                <select className={styles.select} id="q38_insulinRoute" {...register('q38_insulinRoute')}>
                  <option value="">Select...</option>
                  <option value="Subcutaneous">Subcutaneous</option>
                  <option value="Insulin pump">Insulin pump</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_insulinTime">Time Administered</label>
                <input
                  className={styles.input}
                  type="time"
                  id="q38_insulinTime"
                  {...register('q38_insulinTime')}
                />
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Oral Diabetes Medication Given?</label>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q38_oralDiabetesMed" value="Yes" /> Yes</label>
                  <label><DeselectableRadio name="q38_oralDiabetesMed" value="No" /> No</label>
                  <label><DeselectableRadio name="q38_oralDiabetesMed" value="N/A" /> N/A</label>
                </div>
              </div>
            </div>

            <div className={styles.subsec}>Diabetes Symptoms Observed</div>
            <div className={styles.checkRow}>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Polyuria (excessive urination)" /> Polyuria (excessive urination)</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Polydipsia (excessive thirst)" /> Polydipsia (excessive thirst)</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Polyphagia (excessive hunger)" /> Polyphagia (excessive hunger)</label>
            </div>
            <div className={styles.checkRow}>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Fatigue / lethargy" /> Fatigue / lethargy</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Blurred vision" /> Blurred vision</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Numbness / tingling (neuropathy)" /> Numbness / tingling (neuropathy)</label>
            </div>
            <div className={styles.checkRow}>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Slow wound healing" /> Slow wound healing</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Fruity breath odor (ketoacidosis)" /> Fruity breath odor (ketoacidosis)</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Diaphoresis (hypoglycemia)" /> Diaphoresis (hypoglycemia)</label>
            </div>
            <div className={styles.checkRow}>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Tremors / shakiness (hypoglycemia)" /> Tremors / shakiness (hypoglycemia)</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="Confusion / altered mental status" /> Confusion / altered mental status</label>
              <label><input type="checkbox" name="q38_diabetesSymptoms" value="None" /> None</label>
            </div>

            <div className={styles.subsec}>Foot / Skin Assessment (Diabetes-Specific)</div>
            <div className={styles.row}>
              <div className={styles.f}>
                <label className={styles.label}>Foot Inspection Performed?</label>
                <div className={styles.radioRow}>
                  <label><DeselectableRadio name="q38_footInspection" value="Yes" /> Yes</label>
                  <label><DeselectableRadio name="q38_footInspection" value="No" /> No</label>
                </div>
              </div>
              <div className={styles.f}>
                <label className={styles.label} htmlFor="q38_footFindings">Findings</label>
                <select className={styles.select} id="q38_footFindings" {...register('q38_footFindings')}>
                  <option value="">Select...</option>
                  <option value="WNL">WNL</option>
                  <option value="Redness / irritation">Redness / irritation</option>
                  <option value="Wound / ulcer">Wound / ulcer</option>
                  <option value="Numbness reported">Numbness reported</option>
                  <option value="Color changes">Color changes</option>
                  <option value="Swelling">Swelling</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>

            <div className={styles.row}>
              <div className={styles.f} style={{ flex: '1 1 100%' }}>
                <label className={styles.label} htmlFor="q38_endocrineNotes">Notes</label>
                <textarea
                  className={styles.textarea}
                  id="q38_endocrineNotes"
                  {...register('q38_endocrineNotes')}
                  rows={2}
                  placeholder="Additional endocrine/diabetes observations..."
                />
              </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
