import { Document, Page, Text, View, StyleSheet, pdf } from '@react-pdf/renderer';
import { formatDateUS } from '@/lib/dateFormat';
import { fieldRows, formatDate, SOURCE_LABEL, STAGE_LABEL, type Referral } from './types';

const styles = StyleSheet.create({
  page: { padding: 36, fontFamily: 'Helvetica', fontSize: 10, color: '#111', lineHeight: 1.3 },
  header: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, paddingBottom: 8 },
  brand: { fontFamily: 'Helvetica-Bold', fontSize: 14 },
  meta: { textAlign: 'right', fontSize: 9 },
  name: { fontFamily: 'Helvetica-Bold', fontSize: 16, marginTop: 10 },
  contact: { marginTop: 3, marginBottom: 10 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderColor: '#aaa' },
  label: { width: '30%', backgroundColor: '#f2f2f2', fontFamily: 'Helvetica-Bold', padding: 5 },
  value: { width: '70%', padding: 5 },
  heading: { fontFamily: 'Helvetica-Bold', marginTop: 12, marginBottom: 4 },
  attempt: { width: '14%', padding: 5 },
  date: { width: '18%', padding: 5 },
  outcome: { flex: 1, padding: 5 },
  line: { height: 16, borderBottomWidth: 0.5, borderColor: '#aaa' },
});

/** Build the same call sheets locally, including the writable log for each referral. */
export async function makeCallSheetFile(referrals: Referral[], fileName: string): Promise<File> {
  const blob = await pdf(
    <Document title={fileName}>
      {referrals.map(r => (
        <Page key={r.id} size="LETTER" style={styles.page}>
          <View style={styles.header}>
            <View><Text style={styles.brand}>Heart &amp; Soul Healthcare</Text><Text>Referral Call Sheet</Text></View>
            <View style={styles.meta}>
              <Text>Source: {SOURCE_LABEL[r.source] ?? r.source}</Text>
              <Text>Received: {formatDate(r.submittedAt)}</Text>
              <Text>Stage: {STAGE_LABEL[r.stage]}</Text>
            </View>
          </View>
          <Text style={styles.name}>{r.clientName || 'Referral'}</Text>
          <Text style={styles.contact}>Phone: {r.clientPhone || '________________'}     Email: {r.clientEmail || '________________'}</Text>
          {fieldRows(r).map((row, i) => (
            <View key={i} style={styles.row}>
              <Text style={styles.label}>{row.label}</Text>
              <Text style={styles.value}>{row.value ? formatDateUS(row.value) : ''}</Text>
            </View>
          ))}
          <View wrap={false}>
            <Text style={styles.heading}>Outreach Log</Text>
            <View style={styles.row}>
              <Text style={styles.attempt}>Attempt</Text><Text style={styles.date}>Date</Text>
              <Text style={styles.date}>Time</Text><Text style={styles.outcome}>Outcome</Text>
            </View>
            {[1, 2, 3].map(n => (
              <View key={n} style={styles.row}>
                <Text style={styles.attempt}>{n}</Text><Text style={styles.date}>__________</Text>
                <Text style={styles.date}>__________</Text><Text style={styles.outcome}>[ ] Reached   [ ] Voicemail   [ ] No Answer</Text>
              </View>
            ))}
            <Text style={{ marginTop: 8 }}>Follow-up date: _________________     Result: [ ] Scheduled   [ ] Needs Info   [ ] Not Interested</Text>
          </View>
          <View wrap={false}>
            <Text style={styles.heading}>Notes</Text>
            {Array.from({ length: 6 }, (_, i) => <View key={i} style={styles.line} />)}
          </View>
        </Page>
      ))}
    </Document>,
  ).toBlob();
  return new File([blob], fileName + '.pdf', { type: 'application/pdf' });
}
