export const contactGroups: [string, number[]][] = [
  ["Primary guardian", [10,11,12,13]],
  ["Second guardian", [14,15,16,17]],
  ["Emergency contact", [18,19]],
  ["Membership", [22,23,24,25]],
];
export const editableColumns = [1,3,4,5,...contactGroups.flatMap(([,cols]) => cols),30];
export type FormValues = Record<string,string>;
export type EditSnapshot = {
  version: string;
  fields: FormValues;
  labels: string[];
  receipt: string;
  payment: string;
  gi: string;
  gearPaid: string;
  gearLocked: boolean;
  gearInfo: string;
  history: string[][];
};
