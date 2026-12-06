export const trainingPatient = {
  id: 'training-riley-example',
  name: 'Riley Example',
  recordNumber: 'TRAIN-001',
};

export interface TrainingDischargeSummary {
  id: string;
  patientId: string;
  patientName: string;
  recordNumber: string;
  source: string;
  dischargeDate: string;
  signedBy: string;
  status: 'Final';
  body: string;
}

export interface FiledTrainingSummary {
  summary: TrainingDischargeSummary;
  savedAt: string;
  savedBy: string;
}
