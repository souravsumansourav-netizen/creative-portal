/** Delivery file name for PDP / performance: SKU in capitals, _1 for the mood shot and _2 for the model shot.
 *  The ZIP download (supabase/functions/batch-download) uses the same rule: keep the two in step. */
export const deliveryName = (sku: string, shotType: string) => `${sku.trim().toUpperCase()}_${shotType === "model" ? 2 : 1}.jpg`;
