// Shapes of the JSON the API sends and receives, under the names the app uses.
// They are aliases of the types generated from the contract (docs/api/v1.yaml,
// `npm run api:types`). Nobody writes a shape by hand here.

import type { components } from '../api/v1';

type Schemas = components['schemas'];

export type ApiErrorDto = Schemas['Error'];
export type NewGroupInput = Schemas['NewGroup'];
export type CreatedGroupDto = Schemas['CreatedGroup'];
export type CreatedIdDto = Schemas['CreatedId'];
export type OkDto = Schemas['Ok'];
export type MemberDto = Schemas['Member'];
export type MemberUpdateInput = Schemas['MemberUpdate'];
export type BalanceDto = Schemas['Balance'];
export type GroupInfoDto = Schemas['GroupInfo'];
export type GroupInfoAnswerDto = Schemas['GroupInfoAnswer'];
export type GroupDto = Schemas['Group'];
export type ItemKind = Schemas['ItemKind'];
export type ReceiptSource = Schemas['ReceiptSource'];
export type ScanDto = Schemas['Scan'];
export type ScanItemDto = Schemas['ScanItem'];
export type ItemInput = Schemas['ItemInput'];
export type ReceiptInput = Schemas['ReceiptInput'];
export type ReceiptSummaryDto = Schemas['ReceiptSummary'];
export type ItemDto = Schemas['Item'];
export type ChangeDto = Schemas['Change'];
export type ReceiptDetailDto = Schemas['ReceiptDetail'];
export type TransferDto = Schemas['Transfer'];
export type PaymentInput = Schemas['PaymentInput'];
export type PaymentDto = Schemas['Payment'];
export type HistoryDto = Schemas['History'];
