-- Restore the row-level event interceptor triggers that
-- scripts/fix-duplicate-triggers.sql removed from deployed databases.
--
-- information_schema.triggers returns one row per (trigger, event), so a
-- trigger declared as BEFORE INSERT OR UPDATE OR DELETE appeared three times
-- under the same name. The old script treated those rows as duplicates and
-- dropped the trigger while "keeping" the same name, silently removing every
-- trg_event_sync_* / trg_event_after_sync_* interceptor. Without them
-- sync_create_supplier_entries never runs, so suppliers created afterwards have
-- no supplierPayment / supplierShipping / supplierTax rows, and purchase order
-- creation fails with PGRST116 when it reads those rows.
--
-- The lists below are the merged result of every attach_event_trigger() call in
-- packages/database/supabase/migrations as of 20261026. Re-running is safe:
-- attach_event_trigger() drops and recreates the row-level triggers, and the
-- async (PGMQ) triggers are recreated identically. When a new interceptor is
-- added to a table, add it to the array here as well, because
-- attach_event_trigger() does not merge arrays on its own.

-- last defined in 20260210171712_attach-contact-location-event-triggers.sql
SELECT attach_event_trigger('address', ARRAY['sync_address_to_parent']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('companyIntegration', ARRAY['sync_verify_integration']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260210171712_attach-contact-location-event-triggers.sql
SELECT attach_event_trigger('contact', ARRAY['sync_contact_to_parent']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031801_customer-supplier-interceptors.sql
SELECT attach_event_trigger('customer', ARRAY['sync_update_customer_type_group']::TEXT[], ARRAY['sync_create_customer_entries', 'sync_create_customer_org_group']::TEXT[]);
-- last defined in 20260410031808_account-group-interceptors.sql
SELECT attach_event_trigger('customerAccount', ARRAY[]::TEXT[], ARRAY['sync_add_customer_account_to_group']::TEXT[]);
-- last defined in 20260414120001_customer-item-price-override.sql
SELECT attach_event_trigger('customerItemPriceOverride', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260414120001_customer-item-price-override.sql
SELECT attach_event_trigger('customerItemPriceOverrideBreak', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('customerPartToItem', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('customerPayment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('customerShipping', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260430000001_tax-status.sql
SELECT attach_event_trigger('customerTax', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260501191500_drop_type_posting_group_interceptors.sql
SELECT attach_event_trigger('customerType', ARRAY['sync_update_customer_type_group_name']::TEXT[], ARRAY['sync_create_customer_type_group']::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('document', ARRAY['sync_edit_document_transaction']::TEXT[], ARRAY['sync_upload_document_transaction']::TEXT[]);
-- last defined in 20260410031806_employee-group-interceptors.sql
SELECT attach_event_trigger('employee', ARRAY['sync_update_employee_type_membership']::TEXT[], ARRAY['sync_add_employee_to_type_group']::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('employeeJob', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031806_employee-group-interceptors.sql
SELECT attach_event_trigger('employeeType', ARRAY['sync_update_employee_type_group']::TEXT[], ARRAY['sync_create_employee_type_group']::TEXT[]);
-- last defined in 20260524143827_fixed-assets.sql
SELECT attach_event_trigger('fixedAsset', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260204080000_async-search-triggers.sql
SELECT attach_event_trigger('gauge', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('gaugeCalibrationRecord', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260428100000_propagate-item-readable-id-to-tracked-entity.sql
SELECT attach_event_trigger('item', ARRAY[]::TEXT[], ARRAY[ 'sync_create_item_related_records', 'sync_create_make_method_related_records', 'sync_propagate_item_readable_id_to_tracked_entity' ]::TEXT[]);
-- last defined in 20260212164223_attach_audit_table_triggers.sql
SELECT attach_event_trigger('itemCost', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('itemPlanning', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260709120001_drop-broken-interceptors.sql
SELECT attach_event_trigger('itemPostingGroup', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('itemReplenishment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260513130000_audit-item-shelf-life-history.sql
SELECT attach_event_trigger('itemShelfLife', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('itemUnitSalePrice', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031803_job-interceptors.sql
SELECT attach_event_trigger('job', ARRAY['sync_job_complete_or_canceled']::TEXT[], ARRAY['sync_insert_job_make_method']::TEXT[]);
-- last defined in 20260410031810_make-method-interceptors.sql
SELECT attach_event_trigger('jobMakeMethod', ARRAY['sync_update_tracked_entity_on_job_make_method', 'sync_delete_tracked_entity_on_job_make_method']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031810_make-method-interceptors.sql
SELECT attach_event_trigger('jobMaterial', ARRAY['sync_update_job_material_make_method_item_id']::TEXT[], ARRAY['sync_insert_job_material_make_method']::TEXT[]);
-- last defined in 20260427130000_shelf-life-start-on-receipt.sql
SELECT attach_event_trigger('jobOperation', ARRAY['sync_finish_job_operation']::TEXT[], ARRAY[ 'set_shelf_life_on_operation_done', 'set_shelf_life_on_operation_started' ]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('jobOperationDependency', ARRAY[]::TEXT[], ARRAY['sync_set_initial_dependency_status']::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('location', ARRAY[]::TEXT[], ARRAY['sync_create_location_related_records']::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('maintenanceDispatch', ARRAY[]::TEXT[], ARRAY['sync_on_maintenance_dispatch_complete']::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('maintenanceDispatchComment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('maintenanceDispatchEvent', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('maintenanceSchedule', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('maintenanceScheduleItem', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260204080000_async-search-triggers.sql
SELECT attach_event_trigger('nonConformance', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('nonConformanceActionTask', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('nonConformanceApprovalTask', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('nonConformanceItem', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('nonConformanceRequiredAction', ARRAY['sync_protect_system_required_actions']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('nonConformanceSupplier', ARRAY[]::TEXT[], ARRAY['sync_create_nc_external_link']::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('procedure', ARRAY['sync_archive_other_procedures']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031809_production-interceptors.sql
SELECT attach_event_trigger('productionEvent', ARRAY['sync_set_job_operation_in_progress']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031809_production-interceptors.sql
SELECT attach_event_trigger('productionQuantity', ARRAY['sync_update_job_operation_quantities']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260205180700_prevent-posted-invoice-deletion.sql
SELECT attach_event_trigger('purchaseInvoice', ARRAY['prevent_posted_purchase_invoice_deletion']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260416000000_fix-purchase-invoice-line-price-change-interceptor.sql
SELECT attach_event_trigger('purchaseInvoiceLine', ARRAY[]::TEXT[], ARRAY['sync_purchase_invoice_line_price_change']::TEXT[]);
-- last defined in 20260204080000_async-search-triggers.sql
SELECT attach_event_trigger('purchaseOrder', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('purchaseOrderDelivery', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260119084845_event_system_register_triggers.sql
SELECT attach_event_trigger('purchaseOrderLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('purchaseOrderPayment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('qualityDocument', ARRAY['sync_archive_other_quality_documents']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031804_exchange-rate-interceptors.sql
SELECT attach_event_trigger('quote', ARRAY['sync_update_quote_exchange_rate']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031810_make-method-interceptors.sql
SELECT attach_event_trigger('quoteLine', ARRAY['sync_update_quote_line_make_method_item_id']::TEXT[], ARRAY['sync_insert_quote_line_make_method']::TEXT[]);
-- last defined in 20260410031810_make-method-interceptors.sql
SELECT attach_event_trigger('quoteMaterial', ARRAY['sync_update_quote_material_make_method_item_id']::TEXT[], ARRAY['sync_insert_quote_material_make_method']::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('receipt', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('receiptLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260205180700_prevent-posted-invoice-deletion.sql
SELECT attach_event_trigger('salesInvoice', ARRAY['prevent_posted_sales_invoice_deletion']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('salesInvoiceLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('salesInvoiceShipment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031804_exchange-rate-interceptors.sql
SELECT attach_event_trigger('salesOrder', ARRAY['sync_update_sales_order_exchange_rate']::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260119084845_event_system_register_triggers.sql
SELECT attach_event_trigger('salesOrderLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('salesOrderPayment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('salesOrderShipment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260204080000_async-search-triggers.sql
SELECT attach_event_trigger('salesRfq', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('shipment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('shipmentLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('stockTransfer', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031811_remaining-interceptors.sql
SELECT attach_event_trigger('stockTransferLine', ARRAY[]::TEXT[], ARRAY['sync_update_stock_transfer_status']::TEXT[]);
-- last defined in 20260417000200_storage-unit-nesting-and-type.sql
SELECT attach_event_trigger('storageUnit', ARRAY[ 'storage_unit_enforce_same_location', 'storage_unit_block_location_change_with_children', 'storage_unit_enforce_no_cycle' ]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260410031801_customer-supplier-interceptors.sql
SELECT attach_event_trigger('supplier', ARRAY['sync_update_supplier_type_group']::TEXT[], ARRAY['sync_create_supplier_entries', 'sync_create_supplier_org_group']::TEXT[]);
-- last defined in 20260410031808_account-group-interceptors.sql
SELECT attach_event_trigger('supplierAccount', ARRAY[]::TEXT[], ARRAY['sync_add_supplier_account_to_group']::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('supplierPart', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('supplierPayment', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260204080000_async-search-triggers.sql
SELECT attach_event_trigger('supplierQuote', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('supplierQuoteLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('supplierShipping', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260430000001_tax-status.sql
SELECT attach_event_trigger('supplierTax', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260501191500_drop_type_posting_group_interceptors.sql
SELECT attach_event_trigger('supplierType', ARRAY['sync_update_supplier_type_group_name']::TEXT[], ARRAY['sync_create_supplier_type_group']::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('warehouseTransfer', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('warehouseTransferLine', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('workCenter', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);
-- last defined in 20260218000000_expand_audit_log_entities.sql
SELECT attach_event_trigger('workCenterProcess', ARRAY[]::TEXT[], ARRAY[]::TEXT[]);

-- user: no companyId column, so attach_event_trigger() cannot be used.
DROP TRIGGER IF EXISTS "trg_event_after_sync_user" ON "user";
CREATE TRIGGER "trg_event_after_sync_user"
AFTER INSERT OR UPDATE OR DELETE ON "user"
FOR EACH ROW
EXECUTE FUNCTION public.dispatch_event_after_interceptors('sync_create_user_identity_group', 'sync_update_user_identity_group');
-- company: no companyId column, so attach_event_trigger() cannot be used.
DROP TRIGGER IF EXISTS "trg_event_after_sync_company" ON "company";
CREATE TRIGGER "trg_event_after_sync_company"
AFTER INSERT OR UPDATE OR DELETE ON "company"
FOR EACH ROW
EXECUTE FUNCTION public.dispatch_event_after_interceptors('sync_insert_company_related_records');


-- Fail the migration instead of leaving the database without the business
-- interceptors the application depends on.
DO $$
DECLARE
  v_sync INTEGER;
  v_after_sync INTEGER;
BEGIN
  SELECT count(*) INTO v_sync
  FROM pg_trigger
  WHERE tgisinternal = FALSE
    AND tgenabled = 'O'
    AND starts_with(tgname, 'trg_event_sync_');

  SELECT count(*) INTO v_after_sync
  FROM pg_trigger
  WHERE tgisinternal = FALSE
    AND tgenabled = 'O'
    AND starts_with(tgname, 'trg_event_after_sync_');

  IF v_sync < 26 THEN
    RAISE EXCEPTION
      'expected at least 26 BEFORE ROW interceptor triggers, found %',
      v_sync;
  END IF;

  IF v_after_sync < 23 THEN
    RAISE EXCEPTION
      'expected at least 23 AFTER ROW interceptor triggers, found %',
      v_after_sync;
  END IF;
END;
$$;
