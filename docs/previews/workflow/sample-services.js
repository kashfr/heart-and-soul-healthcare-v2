// Local fixtures for the services imported by the production note sections.
const emptyList = async () => [];
export const getCareTasks = emptyList;
export const getMarOrders = emptyList;
export const getMarOrdersStrict = emptyList;
export const getAdministrationsForDay = emptyList;
export const getAdministrationsForOrder = emptyList;
export const orderAppliesOn = () => false;
export const orderRecordsValue = () => false;
export function subscribeStagedChanges(_id, _uid, listener) {
  listener([]);
  return () => {};
}
function unavailable() { throw new Error('Order changes are available in the signed-in application.'); }
export const stageChangeRequest = unavailable;
export const removeStagedChange = unavailable;
export const authedFetch = unavailable;
