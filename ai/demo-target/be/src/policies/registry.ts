// 자동 생성 파일: ai/patcher가 conditions.json으로 만든다. 직접 고치지 않는다.
import type { ConditionHandler } from "./types.ts";
import * as concentrationMax from "./conditions/concentration_max.ts";
import * as documentRequired from "./conditions/document_required.ts";
import * as permitRequired from "./conditions/permit_required.ts";
import * as productFormLimit from "./conditions/product_form_limit.ts";
import * as prohibited from "./conditions/prohibited.ts";
import * as supplyDaysMax from "./conditions/supply_days_max.ts";
import * as totalAmountMax from "./conditions/total_amount_max.ts";

export const HANDLERS: Record<string, ConditionHandler> = {
  CONCENTRATION_MAX: concentrationMax.handle,
  DOCUMENT_REQUIRED: documentRequired.handle,
  PERMIT_REQUIRED: permitRequired.handle,
  PRODUCT_FORM_LIMIT: productFormLimit.handle,
  PROHIBITED: prohibited.handle,
  SUPPLY_DAYS_MAX: supplyDaysMax.handle,
  TOTAL_AMOUNT_MAX: totalAmountMax.handle,
};
