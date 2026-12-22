// Schema-synchronized Supabase types covering the schema in
// supabase/migrations/ through 20260811225000. Once you provision Supabase,
// regenerate this file
// from the actual schema to pick up policies, function returns, and any
// drift:
//
//   npx supabase gen types typescript \
//     --project-id YOUR-PROJECT-REF > lib/supabase/database.types.ts
//
//   # or, with the local CLI linked:
//   npm run db:types
//
// Until then this hand-written shape keeps the Supabase clients usable
// from typed call sites.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = "realtor" | "admin";

export type BookingStatus =
  | "requested"
  | "confirmed"
  | "shot"
  | "editing"
  | "delivered"
  | "cancelled";

export type DeliverableType =
  | "photo_gallery"
  | "virtual_tour"
  | "floor_plan"
  | "video"
  | "aerial";

export type DeliverableSource = "fotello" | "iguide" | "manual";

export type BookingRequestStatus =
  | "new"
  | "reviewing"
  | "accepted"
  | "declined";

export type CatalogItemKind = "bundle" | "a_la_carte" | "addon";

export type ListingWebsiteTemplate =
  | "estate_cinematic"
  | "clean_mls_plus"
  | "modern_forest"
  | "editorial_magazine";

interface ProfilesTable {
  Row: {
    id: string;
    organization_id: string;
    email: string;
    full_name: string | null;
    phone: string | null;
    alternate_phones: string[];
    brokerage: string | null;
    profile_photo_url: string | null;
    brokerage_logo_url: string | null;
    website_url: string | null;
    instagram_url: string | null;
    delivery_cc_emails: string[];
    internal_notes: string | null;
    ai_memory: Json;
    archived_at: string | null;
    role: UserRole;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id: string;
    organization_id?: string;
    email: string;
    full_name?: string | null;
    phone?: string | null;
    alternate_phones?: string[];
    brokerage?: string | null;
    profile_photo_url?: string | null;
    brokerage_logo_url?: string | null;
    website_url?: string | null;
    instagram_url?: string | null;
    delivery_cc_emails?: string[];
    internal_notes?: string | null;
    ai_memory?: Json;
    archived_at?: string | null;
    role?: UserRole;
  };
  Update: Partial<ProfilesTable["Insert"]>;
  Relationships: [];
}

interface BetaCompanyInvitesTable {
  Row: {
    id: string;
    email: string;
    token_hash: string;
    invited_by: string;
    created_at: string;
    expires_at: string;
    delivery_status: "pending" | "confirmed" | "unconfirmed";
    delivery_attempted_at: string | null;
    status: "issued" | "provisioning" | "completed" | "revoked" | "reconciliation_required";
    revoked_at: string | null;
    consumed_at: string | null;
    organization_id: string | null;
    auth_user_id: string | null;
    auth_provisioning_key: string | null;
    provisioning_deadline: string | null;
    admin_name: string | null;
    company_name: string | null;
    company_slug: string | null;
    primary_color: string | null;
    accent_color: string | null;
    copy_catalog: boolean | null;
    source_catalog_organization_id: string | null;
  };
  Insert: {
    id?: string;
    email: string;
    token_hash: string;
    invited_by: string;
    created_at?: string;
    expires_at: string;
    delivery_status?: "pending" | "confirmed" | "unconfirmed";
    delivery_attempted_at?: string | null;
    status?: "issued" | "provisioning" | "completed" | "revoked" | "reconciliation_required";
    revoked_at?: string | null;
    consumed_at?: string | null;
    organization_id?: string | null;
    auth_user_id?: string | null;
    auth_provisioning_key?: string | null;
    provisioning_deadline?: string | null;
    admin_name?: string | null;
    company_name?: string | null;
    company_slug?: string | null;
    primary_color?: string | null;
    accent_color?: string | null;
    copy_catalog?: boolean | null;
    source_catalog_organization_id?: string | null;
  };
  Update: Partial<BetaCompanyInvitesTable["Insert"]>;
  Relationships: [];
}

interface PropertiesTable {
  Row: {
    id: string;
    organization_id: string;
    owner_id: string;
    street_address: string;
    city: string | null;
    province: string | null;
    postal_code: string | null;
    mls_number: string | null;
    notes: string | null;
    archived_at: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    owner_id: string;
    street_address: string;
    city?: string | null;
    province?: string | null;
    postal_code?: string | null;
    mls_number?: string | null;
    notes?: string | null;
    archived_at?: string | null;
  };
  Update: Partial<PropertiesTable["Insert"]>;
  Relationships: [];
}

type WorkflowScope = { organization_id:string; booking_id:string; property_id:string; owner_id:string };
export type DeliveryJob = WorkflowScope & {
  id:string; approved_by:string; fingerprint:string; extras:string[]; due_at:string;
  release_downloads:boolean; photos_confirmed:boolean; booking_version:number;
  updated_at:string; state:"scheduled"|"sending"|"sent"|"check"|"paused"|"cancelled"; detail:string|null;
};
export type PhotoFeedback = WorkflowScope & {
  gallery:string; photo_id:string; favourite:boolean; note:string|null; status:"open"|"completed"|"declined"|null;
  updated_at:string; revision:string;
};
type WorkflowTable<T, K extends keyof T = never> = {
  Row:T; Insert:Omit<T,K> & Partial<Pick<T,K>>; Update:Partial<T>; Relationships:[];
};
type ListingActivity = WorkflowScope & {
  id:string; actor:"realtor"|"system"|"studio"; message:string; created_at:string; dedupe:string|null;
};
type ListingPreferences = {organization_id:string; owner_id:string; colour:string|null; style:string|null};

interface GalleryLayoutTable {
  Row: {
    organization_id: string;
    booking_id: string;
    property_id: string;
    owner_id: string;
    gallery: string;
    photo_order: string[];
    hidden: string[];
    revision: string;
    updated_at: string;
  };
  Insert: Omit<GalleryLayoutTable["Row"], "revision" | "updated_at">;
  Update: Pick<GalleryLayoutTable["Row"], "photo_order" | "hidden">;
  Relationships: [];
}

interface StagingRequestTable {
  Row: {
    id: string;
    organization_id: string;
    property_id: string;
    owner_id: string;
    booking_id: string;
    release_id: string;
    source_ids: string[];
    room: string;
    style: string;
    status: "pending" | "completed" | "declined";
    created_at: string;
    resolved_at: string | null;
  };
  Insert: Omit<StagingRequestTable["Row"], "created_at" | "status" | "resolved_at" | "id">;
  Update: Pick<StagingRequestTable["Row"], "status" | "resolved_at">;
  Relationships: [];
}

interface BookingsTable {
  Row: {
    realtor_media_access: "view" | "download";
    allow_staging_requests: boolean;
    id: string;
    organization_id: string;
    property_id: string;
    owner_id: string;
    public_request_id: string | null;
    public_request_fingerprint: string | null;
    lifecycle_version: number;
    status: BookingStatus;
    scheduled_at: string | null;
    scheduled_ends_at: string | null;
    allow_schedule_overlap: boolean;
    vendor_only: boolean;
    services: string[];
    add_ons: string[];
    square_footage: number | null;
    internal_notes: null;
    client_notes: string | null;
    iguide_id: string | null;
    iguide_portal_id: string | null;
    fotello_listing_id: string | null;
    quickbooks_invoice_id: string | null;
    quickbooks_invoice_number: string | null;
    quickbooks_invoice_url: string | null;
    quickbooks_invoice_status: string | null;
    quickbooks_invoice_total_cents: number | null;
    quickbooks_invoice_synced_at: string | null;
    google_calendar_event_id: string | null;
    google_calendar_event_url: string | null;
    unit_number: string | null;
    is_vacant: "vacant" | "occupied" | "partial" | null;
    include_basement: boolean | null;
    basement_duration_minutes: number;
    reminder_sent_at: string | null;
    suppress_realtor_notifications: boolean;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    property_id: string;
    owner_id: string;
    public_request_id?: string | null;
    public_request_fingerprint?: string | null;
    realtor_media_access?: "view" | "download";
    allow_staging_requests?: boolean;
    status?: BookingStatus;
    scheduled_at?: string | null;
    scheduled_ends_at?: string | null;
    allow_schedule_overlap?: boolean;
    vendor_only?: boolean;
    services?: string[];
    add_ons?: string[];
    square_footage?: number | null;
    client_notes?: string | null;
    iguide_id?: string | null;
    iguide_portal_id?: string | null;
    fotello_listing_id?: string | null;
    quickbooks_invoice_id?: string | null;
    quickbooks_invoice_number?: string | null;
    quickbooks_invoice_url?: string | null;
    quickbooks_invoice_status?: string | null;
    quickbooks_invoice_total_cents?: number | null;
    quickbooks_invoice_synced_at?: string | null;
    google_calendar_event_id?: string | null;
    google_calendar_event_url?: string | null;
    unit_number?: string | null;
    is_vacant?: "vacant" | "occupied" | "partial" | null;
    include_basement?: boolean | null;
    basement_duration_minutes?: number;
    reminder_sent_at?: string | null;
    suppress_realtor_notifications?: boolean;
  };
  Update: Partial<BookingsTable["Insert"]>;
  Relationships: [];
}

interface BookingInternalNotesTable {
  Row: {
    booking_id: string;
    organization_id: string;
    notes: string | null;
    revision: number;
    updated_by: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    booking_id: string;
    organization_id: string;
    notes?: string | null;
    revision?: number;
    updated_by?: string | null;
    created_at?: string;
    updated_at?: string;
  };
  Update: Partial<BookingInternalNotesTable["Insert"]>;
  Relationships: [];
}

interface GoogleCalendarConnectionTable {
  Row: {
    id: number;
    organization_id: string;
    google_account_email: string;
    calendar_id: string;
    display_name: string | null;
    source_color: string;
    source_type: "primary" | "external";
    show_on_admin_calendar: boolean;
    block_availability: boolean;
    write_bookings: boolean;
    refresh_token: string;
    access_token: string | null;
    access_token_expires_at: string | null;
    connected_at: string;
    connected_by: string | null;
    updated_at: string;
  };
  Insert: {
    id?: number;
    organization_id?: string;
    google_account_email: string;
    calendar_id?: string;
    display_name?: string | null;
    source_color?: string;
    source_type?: "primary" | "external";
    show_on_admin_calendar?: boolean;
    block_availability?: boolean;
    write_bookings?: boolean;
    refresh_token: string;
    access_token?: string | null;
    access_token_expires_at?: string | null;
    connected_by?: string | null;
  };
  Update: Partial<GoogleCalendarConnectionTable["Insert"]>;
  Relationships: [];
}

interface OrganizationsTable {
  Row: {
    id: string;
    name: string;
    slug: string;
    primary_color: string | null;
    accent_color: string | null;
    logo_url: string | null;
    booking_hero_image_url: string | null;
    booking_hero_secondary_image_url: string | null;
    email_from_name: string | null;
    reply_to_email: string | null;
    admin_notification_email: string | null;
    invoice_timing: string;
    require_24_hour_notice: boolean;
    lifecycle_status: "onboarding" | "active" | "suspended";
    beta_invitation_id: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    name: string;
    slug: string;
    primary_color?: string | null;
    accent_color?: string | null;
    logo_url?: string | null;
    booking_hero_image_url?: string | null;
    booking_hero_secondary_image_url?: string | null;
    email_from_name?: string | null;
    reply_to_email?: string | null;
    admin_notification_email?: string | null;
    invoice_timing?: string;
    require_24_hour_notice?: boolean;
    lifecycle_status?: "onboarding" | "active" | "suspended";
    beta_invitation_id?: string | null;
  };
  Update: Partial<OrganizationsTable["Insert"]>;
  Relationships: [];
}

interface OrganizationMembersTable {
  Row: {
    organization_id: string;
    profile_id: string;
    role: "owner" | "admin" | "member";
    created_at: string;
  };
  Insert: {
    organization_id: string;
    profile_id: string;
    role?: "owner" | "admin" | "member";
  };
  Update: Partial<OrganizationMembersTable["Insert"]>;
  Relationships: [];
}

interface IntegrationCredentialsTable {
  Row: {
    organization_id: string;
    provider: string;
    credentials: Record<string, string>;
    updated_at: string;
    updated_by: string | null;
  };
  Insert: {
    organization_id?: string;
    provider: string;
    credentials?: Record<string, string>;
    updated_by?: string | null;
  };
  Update: Partial<IntegrationCredentialsTable["Insert"]>;
  Relationships: [];
}

interface IGuideJobsTable {
  Row: {
    id: string;
    organization_id: string;
    booking_id: string;
    property_id: string;
    iguide_id: string;
    alias: string | null;
    work_order_id: string | null;
    default_view_id: string | null;
    status: string;
    match_source: string;
    raw_create_response: Json;
    raw_ready_event: Json | null;
    last_error: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    booking_id: string;
    property_id: string;
    iguide_id: string;
    alias?: string | null;
    work_order_id?: string | null;
    default_view_id?: string | null;
    status?: string;
    match_source?: string;
    raw_create_response?: Json;
    raw_ready_event?: Json | null;
    last_error?: string | null;
  };
  Update: Partial<IGuideJobsTable["Insert"]>;
  Relationships: [];
}

interface IGuideWebhookEventsTable {
  Row: {
    id: string;
    organization_id: string;
    event_type: string;
    iguide_id: string;
    work_order_id: string | null;
    alias: string | null;
    payload_json: Json;
    match_status: string;
    matched_booking_id: string | null;
    match_source: string | null;
    processed_at: string | null;
    last_error: string | null;
    received_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    event_type: string;
    iguide_id: string;
    work_order_id?: string | null;
    alias?: string | null;
    payload_json?: Json;
    match_status?: string;
    matched_booking_id?: string | null;
    match_source?: string | null;
    processed_at?: string | null;
    last_error?: string | null;
  };
  Update: Partial<IGuideWebhookEventsTable["Insert"]>;
  Relationships: [];
}

interface DeliverablesTable {
  Row: {
    id: string;
    organization_id: string;
    booking_id: string;
    property_id: string;
    type: DeliverableType;
    source: DeliverableSource;
    external_id: string | null;
    url: string;
    embed_html: string | null;
    thumbnail_url: string | null;
    metadata: Json;
    ready_at: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    booking_id: string;
    property_id: string;
    type: DeliverableType;
    source: DeliverableSource;
    external_id?: string | null;
    url: string;
    embed_html?: string | null;
    thumbnail_url?: string | null;
    metadata?: Json;
    ready_at?: string | null;
  };
  Update: Partial<DeliverablesTable["Insert"]>;
  Relationships: [];
}

interface BookingRequestsTable {
  Row: {
    id: string;
    organization_id: string;
    status: BookingRequestStatus;
    contact_name: string;
    contact_email: string;
    contact_phone: string | null;
    brokerage: string | null;
    street_address: string;
    city: string | null;
    province: string | null;
    postal_code: string | null;
    square_footage: number | null;
    services: string[];
    add_ons: string[];
    cart: Json;
    preferred_date: string | null;
    preferred_time: string | null;
    notes: string | null;
    booking_id: string | null;
    source: string | null;
    user_agent: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    status?: BookingRequestStatus;
    contact_name: string;
    contact_email: string;
    contact_phone?: string | null;
    brokerage?: string | null;
    street_address: string;
    city?: string | null;
    province?: string | null;
    postal_code?: string | null;
    square_footage?: number | null;
    services?: string[];
    add_ons?: string[];
    cart?: Json;
    preferred_date?: string | null;
    preferred_time?: string | null;
    notes?: string | null;
    booking_id?: string | null;
    source?: string | null;
    user_agent?: string | null;
  };
  Update: Partial<BookingRequestsTable["Insert"]>;
  Relationships: [];
}

interface BusinessHoursTable {
  Row: {
    organization_id: string;
    day_of_week: number; // 0 = Sunday, 6 = Saturday
    start_time: string; // HH:MM:SS
    end_time: string;
    enabled: boolean;
    updated_at: string;
  };
  Insert: {
    organization_id?: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
    enabled?: boolean;
  };
  Update: Partial<BusinessHoursTable["Insert"]>;
  Relationships: [];
}

interface CalendarBlocksTable {
  Row: {
    id: string;
    organization_id: string;
    starts_at: string;
    ends_at: string;
    label: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    starts_at: string;
    ends_at: string;
    label?: string | null;
  };
  Update: Partial<CalendarBlocksTable["Insert"]>;
  Relationships: [];
}

interface QuickBooksConnectionTable {
  Row: {
    id: number;
    organization_id: string;
    environment: "sandbox" | "production";
    realm_id: string;
    refresh_token: string;
    access_token: string | null;
    access_token_expires_at: string | null;
    default_item_id: string | null;
    company_name: string | null;
    invoice_mode: "paused" | "manual" | "automatic";
    auto_enabled_at: string | null;
    taxable_code: string | null;
    untaxed_code: string | null;
    tax_percent: number | null;
    settings_version: string;
    token_version: string;
    refresh_until: string | null;
    connected_at: string;
    connected_by: string | null;
    updated_at: string;
  };
  Insert: {
    id?: number;
    organization_id?: string;
    environment: "sandbox" | "production";
    realm_id: string;
    refresh_token: string;
    access_token?: string | null;
    access_token_expires_at?: string | null;
    default_item_id?: string | null;
    company_name?: string | null;
    invoice_mode?: "paused" | "manual" | "automatic";
    auto_enabled_at?: string | null;
    taxable_code?: string | null;
    untaxed_code?: string | null;
    tax_percent?: number | null;
    settings_version?: string;
    token_version?: string;
    refresh_until?: string | null;
    connected_at?: string;
    connected_by?: string | null;
  };
  Update: Partial<QuickBooksConnectionTable["Insert"]>;
  Relationships: [];
}

interface ServicePricesTable {
  Row: {
    service_id: string;
    organization_id: string;
    price_cents: number;
    taxable: boolean;
    updated_at: string;
    updated_by: string | null;
  };
  Insert: {
    service_id: string;
    organization_id?: string;
    price_cents?: number;
    taxable?: boolean;
    updated_by?: string | null;
  };
  Update: Partial<ServicePricesTable["Insert"]>;
  Relationships: [];
}

interface CatalogItemsTable {
  Row: {
    id: string;
    organization_id: string;
    kind: CatalogItemKind;
    slug: string;
    name: string;
    description: string;
    duration_minutes: number;
    price_cents: number;
    sqft_pricing_enabled: boolean;
    included_sqft: number | null;
    overage_increment_sqft: number | null;
    overage_price_cents: number | null;
    video_overage_threshold_sqft: number | null;
    video_overage_price_cents: number;
    taxable: boolean;
    active: boolean;
    display_order: number;
    is_photo: boolean;
    is_video: boolean;
    is_iguide: boolean;
    is_aerial: boolean;
    require_has_video: boolean;
    require_has_media: boolean;
    require_has_iguide: boolean;
    exclude_has_aerial: boolean;
    badge: string | null;
    highlight: boolean;
    ideal_for: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    kind: CatalogItemKind;
    slug: string;
    name: string;
    description?: string;
    duration_minutes?: number;
    price_cents?: number;
    sqft_pricing_enabled?: boolean;
    included_sqft?: number | null;
    overage_increment_sqft?: number | null;
    overage_price_cents?: number | null;
    video_overage_threshold_sqft?: number | null;
    video_overage_price_cents?: number;
    taxable?: boolean;
    active?: boolean;
    display_order?: number;
    is_photo?: boolean;
    is_video?: boolean;
    is_iguide?: boolean;
    is_aerial?: boolean;
    require_has_video?: boolean;
    require_has_media?: boolean;
    require_has_iguide?: boolean;
    exclude_has_aerial?: boolean;
    badge?: string | null;
    highlight?: boolean;
    ideal_for?: string | null;
  };
  Update: Partial<CatalogItemsTable["Insert"]>;
  Relationships: [];
}

interface CatalogItemExamplesTable {
  Row: {
    id: string;
    organization_id: string;
    catalog_item_id: string;
    title: string;
    description: string | null;
    kind: "video" | "interactive" | "link";
    source_type: "external_url" | "cloudflare_stream";
    external_url: string | null;
    stream_uid: string | null;
    video_width: number | null;
    video_height: number | null;
    sample_group_key: string | null;
    sample_group_label: string | null;
    status: "uploading" | "ready" | "failed" | "deleting";
    active: boolean;
    display_order: number;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    catalog_item_id: string;
    title: string;
    description?: string | null;
    kind: "video" | "interactive" | "link";
    source_type: "external_url" | "cloudflare_stream";
    external_url?: string | null;
    stream_uid?: string | null;
    video_width?: number | null;
    video_height?: number | null;
    sample_group_key?: string | null;
    sample_group_label?: string | null;
    status?: "uploading" | "ready" | "failed" | "deleting";
    active?: boolean;
    display_order?: number;
  };
  Update: Partial<CatalogItemExamplesTable["Insert"]>;
  Relationships: [];
}

interface CatalogItemExamplePlacementsTable {
  Row: {
    id: string;
    organization_id: string;
    catalog_item_id: string;
    source_example_id: string;
    title: string;
    description: string | null;
    display_order: number;
    active: boolean;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    catalog_item_id: string;
    source_example_id: string;
    title: string;
    description?: string | null;
    display_order: number;
    active?: boolean;
    created_at?: string;
    updated_at?: string;
  };
  Update: Partial<CatalogItemExamplePlacementsTable["Insert"]>;
  Relationships: [];
}

interface CatalogStreamUploadClaimsTable {
  Row: {
    id: string;
    organization_id: string;
    catalog_item_id: string | null;
    example_id: string | null;
    stream_uid: string | null;
    state: "claimed" | "provider_unknown" | "provisioned" | "attached" | "completed" | "cleanup_required" | "cleaned";
    created_at: string;
    updated_at: string;
    upload_protocol: "basic" | "tus";
    upload_size: number | null;
    upload_fingerprint: string | null;
    upload_expires_at: string | null;
    upload_url: string | null;
  };
  Insert: {
    id: string;
    organization_id: string;
    catalog_item_id?: string | null;
    example_id?: string | null;
    stream_uid?: string | null;
    state?: "claimed" | "provider_unknown" | "provisioned" | "attached" | "completed" | "cleanup_required" | "cleaned";
    created_at?: string;
    updated_at?: string;
    upload_protocol?: "basic" | "tus";
    upload_size?: number | null;
    upload_fingerprint?: string | null;
    upload_expires_at?: string | null;
    upload_url?: string | null;
  };
  Update: Partial<CatalogStreamUploadClaimsTable["Insert"]>;
  Relationships: [];
}

interface BookingLineItemsTable {
  Row: {
    invoice_taxable: boolean | null;
    id: string;
    booking_id: string;
    catalog_item_id: string;
    item_name: string;
    item_slug: string;
    item_kind: "bundle" | "a_la_carte" | "addon";
    quantity: number;
    unit_price_cents: number;
    unit_duration_minutes: number;
    created_at: string;
  };
  Insert: {
    id?: string;
    booking_id: string;
    catalog_item_id: string;
    item_name: string;
    item_slug: string;
    item_kind: "bundle" | "a_la_carte" | "addon";
    quantity?: number;
    unit_price_cents: number;
    unit_duration_minutes: number;
  };
  Update: Partial<BookingLineItemsTable["Insert"]>;
  Relationships: [];
}

interface IntegrationJobsTable {
  Row: {
    id: string;
    organization_id: string;
    booking_id: string;
    job_type: string;
    idempotency_key: string;
    payload_version: number;
    payload: Json;
    status:
      | "pending"
      | "processing"
      | "retryable"
      | "completed"
      | "skipped"
      | "cancelled"
      | "dead_letter";
    attempts: number;
    max_attempts: number;
    next_attempt_at: string;
    lease_token: string | null;
    locked_at: string | null;
    locked_by: string | null;
    lease_expires_at: string | null;
    provider_external_id: string | null;
    provider_result: Json | null;
    last_error_code: string | null;
    last_error_message: string | null;
    last_error_at: string | null;
    created_at: string;
    updated_at: string;
    completed_at: string | null;
    reconciled_at: string | null;
    reconciled_by: string | null;
    reconciliation_category: string | null;
    reconciliation_note: string | null;
  };
  Insert: {
    id?: string;
    organization_id: string;
    booking_id: string;
    job_type: string;
    idempotency_key: string;
    payload_version?: number;
    payload?: Json;
    status?: IntegrationJobsTable["Row"]["status"];
    attempts?: number;
    max_attempts?: number;
    next_attempt_at?: string;
    lease_token?: string | null;
    locked_at?: string | null;
    locked_by?: string | null;
    lease_expires_at?: string | null;
    provider_external_id?: string | null;
    provider_result?: Json | null;
    last_error_code?: string | null;
    last_error_message?: string | null;
    last_error_at?: string | null;
    created_at?: string;
    updated_at?: string;
    completed_at?: string | null;
    reconciled_at?: string | null;
    reconciled_by?: string | null;
    reconciliation_category?: string | null;
    reconciliation_note?: string | null;
  };
  Update: Partial<IntegrationJobsTable["Insert"]>;
  Relationships: [];
}

interface BookingNotificationsTable {
  Row: {
    id: string;
    booking_id: string;
    kind: string;
    sent_at: string;
    recipient_email: string;
    status: "sent" | "skipped" | "failed";
    provider_message_id: string | null;
    error: string | null;
    metadata: Json;
  };
  Insert: {
    id?: string;
    booking_id: string;
    kind: string;
    sent_at?: string;
    recipient_email: string;
    status?: "sent" | "skipped" | "failed";
    provider_message_id?: string | null;
    error?: string | null;
    metadata?: Json;
  };
  Update: Partial<BookingNotificationsTable["Insert"]>;
  Relationships: [];
}

interface PushSubscriptionsTable {
  Row: {
    id: string;
    organization_id: string;
    profile_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    profile_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent?: string | null;
    created_at?: string;
    updated_at?: string;
  };
  Update: Partial<PushSubscriptionsTable["Insert"]>;
  Relationships: [];
}

interface AutoenhanceBatchesTable {
  Row: {
    id: string;
    organization_id: string;
    booking_id: string;
    property_id: string;
    order_id: string;
    order_name: string;
    upload_mode: "hdr" | "single";
    status: string;
    process_status: string | null;
    brackets_per_image: number;
    settings: Json;
    bracket_ids: string[];
    uploaded_image_ids: string[];
    finished_image_ids: string[];
    iguide_portal_id: string | null;
    iguide_uploaded_image_ids: string[];
    iguide_failed_image_ids: string[];
    last_iguide_push_at: string | null;
    last_error: string | null;
    created_by: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    booking_id: string;
    property_id: string;
    order_id: string;
    order_name: string;
    upload_mode?: "hdr" | "single";
    status?: string;
    process_status?: string | null;
    brackets_per_image?: number;
    settings?: Json;
    bracket_ids?: string[];
    uploaded_image_ids?: string[];
    finished_image_ids?: string[];
    iguide_portal_id?: string | null;
    iguide_uploaded_image_ids?: string[];
    iguide_failed_image_ids?: string[];
    last_iguide_push_at?: string | null;
    last_error?: string | null;
    created_by?: string | null;
  };
  Update: Partial<AutoenhanceBatchesTable["Insert"]>;
  Relationships: [];
}

interface AutoenhanceIGuideUploadsTable {
  Row: {
    id: string;
    organization_id: string;
    batch_id: string;
    booking_id: string;
    iguide_portal_id: string;
    autoenhance_image_id: string;
    filename: string;
    status: "pending" | "uploaded" | "failed";
    iguide_asset_name: string | null;
    iguide_job_id: string | null;
    process_complete: boolean | null;
    warning: string | null;
    error: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    batch_id: string;
    booking_id: string;
    iguide_portal_id: string;
    autoenhance_image_id: string;
    filename: string;
    status?: "pending" | "uploaded" | "failed";
    iguide_asset_name?: string | null;
    iguide_job_id?: string | null;
    process_complete?: boolean | null;
    warning?: string | null;
    error?: string | null;
  };
  Update: Partial<AutoenhanceIGuideUploadsTable["Insert"]> & {
    media_expected_claim?: string | null;
  };
  Relationships: [];
}

interface TelegramConnectionsTable {
  Row: {
    id: string;
    organization_id: string;
    profile_id: string;
    telegram_chat_id: number | null;
    telegram_user_id: number | null;
    username: string | null;
    first_name: string | null;
    last_name: string | null;
    connect_token_hash: string | null;
    token_expires_at: string | null;
    connected_at: string | null;
    revoked_at: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    profile_id: string;
    telegram_chat_id?: number | null;
    telegram_user_id?: number | null;
    username?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    connect_token_hash?: string | null;
    token_expires_at?: string | null;
    connected_at?: string | null;
    revoked_at?: string | null;
  };
  Update: Partial<TelegramConnectionsTable["Insert"]>;
  Relationships: [];
}

interface AssistantActionLogsTable {
  Row: {
    id: string;
    organization_id: string;
    actor_profile_id: string | null;
    action_type: string;
    target_booking_id: string | null;
    target_realtor_id: string | null;
    label: string;
    details: string;
    payload: Json;
    undo_payload: Json | null;
    result_status: "success" | "failed";
    result_message: string;
    undone_at: string | null;
    undone_by: string | null;
    undo_result_message: string | null;
    created_at: string;
  };
  Insert: {
    id?: string;
    organization_id: string;
    actor_profile_id?: string | null;
    action_type: string;
    target_booking_id?: string | null;
    target_realtor_id?: string | null;
    label?: string;
    details?: string;
    payload?: Json;
    undo_payload?: Json | null;
    result_status: "success" | "failed";
    result_message?: string;
    undone_at?: string | null;
    undone_by?: string | null;
    undo_result_message?: string | null;
  };
  Update: Partial<AssistantActionLogsTable["Insert"]>;
  Relationships: [];
}

interface ListingWebsitesTable {
  Row: {
    id: string;
    organization_id: string;
    property_id: string;
    booking_id: string | null;
    owner_id: string;
    template: ListingWebsiteTemplate;
    slug: string;
    is_published: boolean;
    headline: string | null;
    description: string | null;
    feature_bullets: string[];
    included_sections: string[];
    gallery_image_urls: string[] | null;
    hero_image_url: string | null;
    agent_name: string | null;
    agent_email: string | null;
    agent_phone: string | null;
    brokerage_name: string | null;
    cta_text: string | null;
    cta_url: string | null;
    created_at: string;
    updated_at: string;
  };
  Insert: {
    id?: string;
    organization_id?: string;
    property_id: string;
    booking_id?: string | null;
    owner_id: string;
    template?: ListingWebsiteTemplate;
    slug: string;
    is_published?: boolean;
    headline?: string | null;
    description?: string | null;
    feature_bullets?: string[];
    included_sections?: string[];
    gallery_image_urls?: string[] | null;
    hero_image_url?: string | null;
    agent_name?: string | null;
    agent_email?: string | null;
    agent_phone?: string | null;
    brokerage_name?: string | null;
    cta_text?: string | null;
    cta_url?: string | null;
  };
  Update: Partial<ListingWebsitesTable["Insert"]>;
  Relationships: [];
}

type CanonicalMediaTable<Row, RequiredInsert extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, RequiredInsert> & Partial<Omit<Row, RequiredInsert>>;
  Update: Partial<Row>;
  Relationships: [];
};

type MediaBatchesTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; booking_id: string;
  source_provider: string; provider_connection_key: string; provider_job_id: string;
  provider_revision: number; created_by: string | null; created_at: string;
}, "organization_id" | "property_id" | "booking_id" | "source_provider" | "provider_connection_key" | "provider_job_id">;
type MediaAssetsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  source_provider: string; provider_connection_key: string; provider_job_id: string;
  provider_output_id: string; provider_revision: number; media_kind: string;
  original_filename: string | null; capture_sequence: number | null; created_at: string;
}, "organization_id" | "property_id" | "batch_id" | "source_provider" | "provider_connection_key" | "provider_job_id" | "provider_output_id">;
type MediaVersionsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  asset_id: string; version_number: number; parent_version_id: string | null;
  ingest_state: string; object_tier: string | null; bucket_name: string | null;
  object_key: string | null; sha256: string | null; byte_size: number | null;
  mime_type: string | null; width_px: number | null; height_px: number | null;
  edit_class: string; disclosure_class: string; rights_effective_at: string | null;
  rights_expires_at: string | null; accepted_at: string | null; created_at: string;
}, "organization_id" | "property_id" | "batch_id" | "asset_id" | "version_number">;
type MediaDerivativesTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  source_version_id: string; profile_id: string; profile_version: number;
  derivative_class: string; profile_status: string; status: string;
  bucket_name: string | null; object_key: string | null; sha256: string | null;
  byte_size: number | null; mime_type: string | null; width_px: number | null;
  height_px: number | null; ready_at: string | null; created_at: string; updated_at: string;
}, "organization_id" | "property_id" | "batch_id" | "source_version_id" | "profile_id" | "profile_version" | "derivative_class" | "profile_status">;
type ProviderEventsTable = CanonicalMediaTable<{
  id: string; organization_id: string; provider: string; provider_connection_key: string;
  provider_event_id: string; event_type: string; batch_id: string | null;
  payload_sha256: string; payload_redacted: Json; occurred_at: string | null; received_at: string;
}, "organization_id" | "provider" | "provider_connection_key" | "provider_event_id" | "event_type" | "payload_sha256">;
type MediaIngestJobsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  provider_event_id: string | null; job_kind: string; idempotency_key: string;
  state: string; attempts: number; max_attempts: number; next_attempt_at: string;
  last_error_code: string | null; last_error_at: string | null; completed_at: string | null;
  finals_release_id: string | null;
  finals_package_checkpoints: Json;
  finals_version_id: string | null; finals_sha256: string | null; finals_byte_size: number | null;
  finals_quarantine_key: string | null; finals_actor_id: string | null; finals_deadline: string | null;
  finals_lease_token: string | null; finals_lease_started_at: string | null;
  finals_lease_expires_at: string | null; finals_worker_id: string | null;
  created_at: string; updated_at: string;
}, "organization_id" | "property_id" | "batch_id" | "job_kind" | "idempotency_key">;
type MediaJobAttemptsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  job_id: string; attempt_number: number; worker_id: string; outcome: string;
  error_code: string | null; started_at: string; finished_at: string | null; created_at: string;
}, "organization_id" | "property_id" | "batch_id" | "job_id" | "attempt_number" | "worker_id" | "outcome" | "started_at">;
type GalleryReleasesTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  revision_number: number; supersedes_release_id: string | null; state: string;
  manifest_version: number; manifest: Json | null; manifest_sha256: string | null;
  approved_by: string | null; approved_at: string | null; withdrawn_at: string | null;
  created_by: string | null; created_at: string; updated_at: string;
}, "organization_id" | "property_id" | "batch_id" | "revision_number">;
type GalleryReleaseItemsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  release_id: string; media_version_id: string; display_derivative_id: string;
  download_derivative_id: string | null; position: number; display_filename: string;
  alt_text: string | null; approval_state: string; approved_by: string | null;
  approved_at: string | null; created_at: string;
}, "organization_id" | "property_id" | "batch_id" | "release_id" | "media_version_id" | "display_derivative_id" | "position" | "display_filename">;
type MediaPackagesTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  release_id: string; package_type: string; manifest_sha256: string; status: string;
  bucket_name: string | null; object_key: string | null; package_sha256: string | null;
  byte_size: number | null; entry_count: number | null; ready_at: string | null;
  created_at: string; updated_at: string;
}, "organization_id" | "property_id" | "batch_id" | "release_id" | "package_type" | "manifest_sha256">;
type DownloadGrantsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  release_id: string; package_id: string; grantee_profile_id: string | null;
  grantee_email_hash: string | null; token_key_id: string; token_hash: string;
  expires_at: string; max_resolutions: number; resolution_count: number;
  revoked_at: string | null; created_by: string | null; created_at: string;
}, "organization_id" | "property_id" | "batch_id" | "release_id" | "package_id" | "token_key_id" | "token_hash" | "expires_at">;
type DownloadEventsTable = CanonicalMediaTable<{
  id: string; organization_id: string; property_id: string; batch_id: string;
  release_id: string; package_id: string; grant_id: string; event_type: string;
  actor_profile_id: string | null; request_id: string; ip_hash: string | null;
  user_agent_hash: string | null; occurred_at: string;
}, "organization_id" | "property_id" | "batch_id" | "release_id" | "package_id" | "grant_id" | "event_type" | "request_id">;
type ListingGalleryItemsTable = CanonicalMediaTable<{
  id: string; organization_id: string; listing_website_id: string; property_id: string;
  batch_id: string; release_id: string; release_item_id: string;
  media_version_id: string; derivative_id: string; position: number;
  created_at: string; removed_at: string | null;
}, "organization_id" | "listing_website_id" | "property_id" | "batch_id" | "release_id" | "release_item_id" | "media_version_id" | "derivative_id" | "position">;

export interface Database {
  public: {
    Tables: {
      booking_video_uploads: WorkflowTable<{
        id: string; organization_id: string; booking_id: string; property_id: string; owner_id: string;
        actor_id: string; title: string; size_bytes: number; fingerprint: string;
        state: "reserved" | "uploading" | "ready" | "removing";
        stream_uid: string | null; upload_url: string | null; share_id: string | null;
        created_at: string; expires_at: string;
      }, "created_at" | "stream_uid" | "upload_url" | "share_id" | "state">;
      floor_plan_devices: WorkflowTable<{
        organization_id: string; actor_id: string; revision: string;
        pairing_hash: string | null; pairing_expires_at: string | null;
        device_hash: string | null; last_seen_at: string | null;
      }, "revision" | "pairing_hash" | "pairing_expires_at" | "device_hash" | "last_seen_at">;
      floor_plan_renders: WorkflowTable<{
        organization_id: string; booking_id: string; actor_id: string; source_key: string; revision: string;
        state: "queued" | "rendering" | "ready" | "failed" | "cancelled";
        queued_at: string; lease_until: string | null; attempts: number; levels: string[];
        completed: number; issue: "source" | "unsupported" | "render" | "storage" | "timeout" | "changed" | null;
      }, "revision" | "queued_at" | "lease_until" | "attempts" | "completed" | "issue" | "levels">;
      lightroom_accounts: WorkflowTable<{
        organization_id: string; actor_id: string; account_id: string; catalog_id: string;
        sealed: string; revision: string; refresh_until: string; auto_fotello: boolean; sample: Json | null;
      }, "refresh_until" | "auto_fotello" | "sample">;
      booking_lightroom_jobs: WorkflowTable<{
        organization_id: string; actor_id: string; account_id: string; catalog_id: string;
        booking_id: string; property_id: string; owner_id: string; state: Json; revision: string; paused: boolean;
        issue: string | null; attempts: number; next_at: string; lease_until: string; checked_at: string | null;
      }, "paused" | "issue" | "attempts" | "next_at" | "lease_until" | "checked_at">;
      booking_listing_photos: WorkflowTable<{
        organization_id: string; actor_id: string; booking_id: string; property_id: string; owner_id: string;
        revision: string; gallery_revision: string | null; pending: Json; published: Json; last_count: number;
      }, "pending" | "published" | "gallery_revision" | "last_count">;
      booking_fotello_sessions: WorkflowTable<{
        organization_id: string;
        booking_id: string;
        property_id: string;
        listing_id: string | null;
        revision: string;
        state: Json;
        updated_at: string;
      }, "updated_at">;
      vendor_contacts: {
        Row: { organization_id: string; email: string; name: string; logo_url: string | null };
        Insert: { organization_id: string; email: string; name: string; logo_url?: string | null };
        Update: { name?: string; logo_url?: string | null };
        Relationships: [];
      };
      booking_vendor_invites: {
        Row: BookingVendorInviteRow;
        Insert: Pick<BookingVendorInviteRow, "organization_id" | "booking_id" | "email" | "name"> &
          Partial<Omit<BookingVendorInviteRow, "organization_id" | "booking_id" | "email" | "name">>;
        Update: Partial<BookingVendorInviteRow>;
        Relationships: [];
      };
      profiles: ProfilesTable;
      realtor_email_preferences: {
        Row: {organization_id:string;profile_id:string;channel:"booking" | "delivery" | "billing" | "delivery_cc";method_id:string};
        Insert: never;
        Update: never;
        Relationships: [];
      };
      realtor_phone_requests: {
        Row: {
          id: string; organization_id: string; profile_id: string; phone: string | null;
          status: "pending" | "approved" | "declined" | "cancelled";
          created_at: string; reviewed_by: string | null; reviewed_at: string | null;
        };
        Insert: never;
        Update: {status: "cancelled"; phone: null};
        Relationships: [{
          foreignKeyName: "phone_request_owner";
          columns: ["organization_id", "profile_id"];
          isOneToOne: false;
          referencedRelation: "profiles";
          referencedColumns: ["organization_id", "id"];
        }];
      };
      realtor_login_methods: {
        Row: { id: string; organization_id: string; profile_id: string; kind: "email" | "phone"; identifier: string; verified_at: string; can_login: boolean };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      organizations: OrganizationsTable;
      organization_members: OrganizationMembersTable;
      beta_company_invites: BetaCompanyInvitesTable;
      properties: PropertiesTable;
      bookings: BookingsTable;
      listing_staging_requests: StagingRequestTable;
      listing_gallery_layouts: GalleryLayoutTable;
      listing_delivery_jobs: WorkflowTable<DeliveryJob,"updated_at">;
      listing_activity: WorkflowTable<ListingActivity,"id"|"created_at"|"dedupe">;
      listing_preferences: WorkflowTable<ListingPreferences,"colour"|"style">;
      listing_photo_feedback: WorkflowTable<PhotoFeedback,"updated_at"|"revision"|"favourite"|"note"|"status">;
      booking_internal_notes: BookingInternalNotesTable;
      deliverables: DeliverablesTable;
      booking_requests: BookingRequestsTable;
      business_hours: BusinessHoursTable;
      calendar_blocks: CalendarBlocksTable;
      quickbooks_connection: QuickBooksConnectionTable;
      service_prices: ServicePricesTable;
      catalog_items: CatalogItemsTable;
      catalog_item_examples: CatalogItemExamplesTable;
      catalog_item_example_placements: CatalogItemExamplePlacementsTable;
      catalog_stream_upload_claims: CatalogStreamUploadClaimsTable;
      booking_line_items: BookingLineItemsTable;
      integration_jobs: IntegrationJobsTable;
      booking_notifications: BookingNotificationsTable;
      booking_lifecycle_notices: {
        Row: { id: string; organization_id: string; booking_id: string; lifecycle_version: number; event: string; recipient: "realtor" | "admin"; scheduled_at: string | null; payload: Json; status: string; attempt_count: number; first_attempt_at: string | null; next_attempt_at: string; lease_token: string | null; lease_expires_at: string | null; provider_id: string | null; error_code: string | null; created_at: string; completed_at: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      push_subscriptions: PushSubscriptionsTable;
      autoenhance_batches: AutoenhanceBatchesTable;
      autoenhance_iguide_uploads: AutoenhanceIGuideUploadsTable;
      telegram_connections: TelegramConnectionsTable;
      assistant_action_logs: AssistantActionLogsTable;
      listing_websites: ListingWebsitesTable;
      media_batches: MediaBatchesTable;
      media_assets: MediaAssetsTable;
      media_versions: MediaVersionsTable;
      media_derivatives: MediaDerivativesTable;
      provider_events: ProviderEventsTable;
      media_ingest_jobs: MediaIngestJobsTable;
      media_job_attempts: MediaJobAttemptsTable;
      gallery_releases: GalleryReleasesTable;
      gallery_release_items: GalleryReleaseItemsTable;
      media_packages: MediaPackagesTable;
      download_grants: DownloadGrantsTable;
      download_events: DownloadEventsTable;
      listing_gallery_items: ListingGalleryItemsTable;
      google_calendar_connection: GoogleCalendarConnectionTable;
      integration_credentials: IntegrationCredentialsTable;
      iguide_jobs: IGuideJobsTable;
      iguide_webhook_events: IGuideWebhookEventsTable;
      auth_recovery_grants: {
        Row: { jti_hash: string; user_id: string; expires_at: string; consumed_at: string | null; created_at: string };
        Insert: { jti_hash: string; user_id: string; expires_at: string; consumed_at?: string | null; created_at?: string };
        Update: { consumed_at?: string | null; expires_at?: string };
        Relationships: [];
      };
      provisioning_cleanup_events: {
        Row: { id: string; auth_user_id: string | null; provisioning_id: string | null; property_id: string | null; status: string; context: string; detail: string | null; created_at: string; resolved_at: string | null };
        Insert: { id: string; auth_user_id?: string | null; provisioning_id?: string | null; property_id?: string | null; status: string; context: string; detail?: string | null; created_at?: string; resolved_at?: string | null };
        Update: { status?: string; detail?: string | null; resolved_at?: string | null };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      manage_booking_video: {
        Args: { p_org: string; p_actor: string; p_booking: string; p_id: string; p_action: string; p_input: Json };
        Returns: string;
      };
      iguide_existing_photo_count: {Args:{p_org:string;p_booking:string;p_property:string;p_owner:string}; Returns:number|null};
      import_iguide_photos: {Args:{p_org:string;p_actor:string;p_booking:string;p_batch:string}; Returns:number};
      release_listing_downloads: {Args:{p_job:string;p_org:string;p_version:number;p_fingerprint:string}; Returns:boolean};
      listing_watch_batch: {Args: Record<never, never>; Returns: {booking_id:string; organization_id:string; admin_id:string}[]};
      booking_email_routes: {
        Args: {p_org:string; p_booking:string};
        Returns: Json;
      };
      save_realtor_preferences: {
        Args: {p_org:string; p_owner:string; p_choices:Json};
        Returns: boolean;
      };
      request_realtor_phone: {
        Args: {p_org:string; p_owner:string; p_phone:string};
        Returns: string;
      };
      review_realtor_phone: {
        Args: {p_org:string; p_reviewer:string; p_request:string; p_approve:boolean};
        Returns: string;
      };
      resolve_realtor_login: {
        Args: { p_org: string; p_kind: string; p_identifier: string };
        Returns: { id: string; email: string }[];
      };
      begin_realtor_method: {
        Args: { p_org: string; p_owner: string; p_id: string; p_kind: string; p_identifier: string; p_proof: string; p_login: boolean };
        Returns: boolean;
      };
      finish_realtor_method: {
        Args: { p_org: string; p_owner: string; p_id: string; p_proof: string };
        Returns: string;
      };
      change_booking_with_lifecycle_notices: {
        Args: { p_organization_id: string; p_booking_id: string; p_expected_version: number; p_event: string; p_initiator: string; p_notices: Json; p_scheduled_at: string | null; p_scheduled_ends_at: string | null };
        Returns: Json;
      };
      claim_booking_lifecycle_notices: {
        Args: { p_not_before: string; p_organization_id: string | null; p_booking_id: string | null; p_limit: number };
        Returns: Database["public"]["Tables"]["booking_lifecycle_notices"]["Row"][];
      };
      finish_booking_lifecycle_notice: {
        Args: { p_organization_id: string; p_id: string; p_lease_token: string; p_provider_id: string | null; p_error_code: string };
        Returns: boolean;
      };
      photo_finals_prepare_release: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_batch:string;p_release:string;p_expected_revision:number;p_versions:Json};Returns:GalleryReleasesTable["Row"]};
      photo_finals_approve_release: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_release:string;p_revision:number;p_hash:string};Returns:Json};
      photo_finals_package_claim: {Args:{p_org:string;p_booking:string;p_property:string;p_job:string;p_worker:string};Returns:Json};
      photo_finals_package_fence: {Args:{p_org:string;p_job:string;p_lease:string};Returns:MediaIngestJobsTable["Row"]};
      photo_finals_package_heartbeat: {Args:{p_org:string;p_job:string;p_lease:string};Returns:undefined};
      photo_finals_package_checkpoint: {Args:{p_org:string;p_job:string;p_lease:string;p_evidence:Json};Returns:undefined};
      photo_finals_identifiers: {Args:{ids:string[]};Returns:undefined};
      photo_finals_package_finish: {Args:{p_org:string;p_job:string;p_lease:string;p_evidence:Json};Returns:undefined};
      photo_finals_package_fail: {Args:{p_org:string;p_job:string;p_lease:string};Returns:undefined};
      photo_finals_package_due: {Args:{p_org:string;p_booking:string;p_property:string};Returns:Json};
      photo_finals_create_intent: {
        Args: {p_org:string;p_actor:string;p_booking:string;p_property:string;p_request:string;p_intent:string;p_sha256:string;p_bytes:number};
        Returns: MediaIngestJobsTable["Row"];
      };
      photo_finals_claim: {Args:{p_org:string;p_booking:string;p_property:string;p_job:string;p_worker:string};Returns:MediaIngestJobsTable["Row"] | null};
      photo_finals_fence: {Args:{p_org:string;p_job:string;p_lease:string};Returns:MediaIngestJobsTable["Row"]};
      photo_finals_stage: {Args:{p_org:string;p_job:string;p_lease:string;p_stage:string};Returns:undefined};
      photo_finals_target: {Args:{p_org:string;p_job:string;p_lease:string};Returns:Json};
      photo_finals_access: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_operator:boolean};Returns:undefined};
      photo_finals_download_begin: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_operator:boolean;p_package:string;p_request:string};Returns:Json};
      photo_finals_download_finish: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_operator:boolean;p_grant:string;p_request:string;p_completed:boolean};Returns:boolean};
      photo_finals_download_revoke: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_grant:string};Returns:undefined};
      photo_finals_inventory: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string};Returns:Json};
      photo_finals_reconcile_expired: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string};Returns:number};
      photo_finals_recover_intent: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_request:string;p_intent:string;p_sha256:string;p_bytes:number};Returns:MediaIngestJobsTable["Row"]};
      photo_finals_current: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_operator:boolean};Returns:Json};
      photo_finals_upload_target: {Args:{p_org:string;p_actor:string;p_booking:string;p_property:string;p_job:string};Returns:MediaIngestJobsTable["Row"]};
      photo_finals_due: {Args:{p_org:string;p_booking:string;p_property:string};Returns:Json};
      photo_finals_accept: {
        Args:{p_org:string;p_job:string;p_lease:string;p_bucket:string;p_width:number;p_height:number};
        Returns:MediaVersionsTable["Row"];
      };
      photo_finals_fail: {Args:{p_org:string;p_job:string;p_lease:string;p_reject:boolean};Returns:undefined};
      admin_booking_search: {
        Args: { p_organization_id: string; p_query?: string; p_filter?: string; p_after?: Json | null };
        Returns: Json;
      };
      admin_realtor_search: {
        Args: { p_organization_id: string; p_query?: string; p_after?: Json | null };
        Returns: Json;
      };
      save_admin_booking_address: {
        Args: { p_organization_id: string; p_actor_id: string; p_booking_id: string;
          p_request_id: string; p_expected_version: number; p_street: string;
          p_unit: string; p_city: string; p_province: string; p_postal: string };
        Returns: { property_id: string; lifecycle_version: number; replayed: boolean; changed: boolean };
      };
      save_admin_booking_aggregate: {
        Args: { p_organization_id: string; p_actor_id: string; p_request_id: string; p_booking_id: string | null; p_expected_version: number | null; p_input: Json };
        Returns: { booking_id: string; property_id: string; lifecycle_version: number; replayed: boolean };
      };
      list_due_booking_reminders: {
        Args: { p_limit?: number };
        Returns: { organization_id: string; booking_id: string; schedule_version: number }[];
      };
      claim_booking_reminder: {
        Args: { p_organization_id: string; p_booking_id: string; p_schedule_version: number; p_lease_token: string };
        Returns: Json;
      };
      authorize_booking_reminder: {
        Args: { p_organization_id: string; p_job_id: string; p_lease_token: string; p_request_hash: string };
        Returns: boolean;
      };
      finish_booking_reminder: {
        Args: { p_organization_id: string; p_job_id: string; p_lease_token: string; p_outcome: string; p_provider_id?: string | null };
        Returns: boolean;
      };
      attach_external_catalog_example: {
        Args: {
          p_organization_id: string;
          p_catalog_item_id: string;
          p_title: string;
          p_description: string | null;
          p_kind: string;
          p_external_url: string;
          p_sample_group_key?: string;
          p_sample_group_label?: string;
        };
        Returns: string | null;
      };
      attach_shared_catalog_stream_example: {
        Args: {
          p_organization_id: string;
          p_catalog_item_id: string;
          p_source_example_id: string;
          p_title: string;
          p_description: string | null;
        };
        Returns: string | null;
      };
      remove_shared_catalog_stream_placement: {
        Args: {
          p_organization_id: string;
          p_placement_id: string;
        };
        Returns: boolean;
      };
      next_catalog_example_display_order: {
        Args: {
          p_organization_id: string;
          p_catalog_item_id: string;
        };
        Returns: number | null;
      };
      begin_catalog_stream_example_deletion: {
        Args: {
          p_example_id: string;
          p_organization_id: string;
        };
        Returns: string | null;
      };
      finalize_catalog_stream_upload: {
        Args: {
          p_example_id: string;
          p_organization_id: string;
          p_stream_uid: string;
          p_outcome: string;
        };
        Returns: boolean;
      };
      record_catalog_stream_example_dimensions: {
        Args: {
          p_example_id: string;
          p_organization_id: string;
          p_stream_uid: string;
          p_video_width: number;
          p_video_height: number;
        };
        Returns: boolean;
      };
      finalize_catalog_stream_upload_with_dimensions: {
        Args: {
          p_example_id: string;
          p_organization_id: string;
          p_stream_uid: string;
          p_video_width: number;
          p_video_height: number;
        };
        Returns: boolean;
      };
      attach_catalog_stream_upload: {
        Args: {
          p_claim_id: string;
          p_organization_id: string;
          p_catalog_item_id: string;
          p_stream_uid: string;
          p_title: string;
          p_description?: string | null;
        };
        Returns: string | null;
      };
      claim_catalog_stream_upload: {
        Args: {
          p_claim_id: string;
          p_organization_id: string;
          p_catalog_item_id: string;
        };
        Returns: string;
      };
      claim_catalog_resumable_upload: {
        Args: { p_claim_id: string; p_organization_id: string; p_catalog_item_id: string;
          p_upload_size: number; p_upload_fingerprint: string };
        Returns: Json;
      };
      is_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      current_organization_id: {
        Args: Record<string, never>;
        Returns: string;
      };
      is_organization_admin: {
        Args: { target_org_id: string };
        Returns: boolean;
      };
      get_booking_internal_notes: {
        Args: {
          p_organization_id: string;
          p_booking_ids: string[];
          p_actor_id: string;
        };
        Returns: Array<{
          booking_id: string;
          notes: string | null;
          revision: number;
        }>;
      };
      update_booking_internal_notes: {
        Args: {
          p_organization_id: string;
          p_booking_id: string;
          p_expected_revision: number;
          p_notes: string | null;
          p_actor_id: string;
        };
        Returns: Array<{
          result_status: string;
          result_notes: string | null;
          result_revision: number | null;
        }>;
      };
      merge_integration_credentials: {
        Args: {
          p_organization_id: string;
          p_provider: string;
          p_fields: Json;
          p_updated_by?: string | null;
        };
        Returns: Json;
      };
      clear_integration_credentials: {
        Args: {
          p_organization_id: string;
          p_provider: string;
          p_fields: string[];
        };
        Returns: Json | null;
      };
      find_company_invitation_auth_user: {
        Args: { p_invitation_id: string };
        Returns: string | null;
      };
      find_realtor_provisioning_auth_user: {
        Args: { p_provisioning_id: string; p_organization_id: string };
        Returns: string | null;
      };
      claim_company_invitation_owner: {
        Args: {
          p_invitation_id: string;
          p_user_id: string;
          p_organization_id: string;
          p_email: string;
          p_full_name: string;
        };
        Returns: undefined;
      };
      issue_beta_company_invite: {
        Args: {
          p_email: string;
          p_token_hash: string;
          p_invited_by: string;
          p_expires_at: string;
        };
        Returns: Json;
      };
      find_beta_auth_user_by_email: {
        Args: { p_email: string };
        Returns: Json | null;
      };
      is_beta_platform_actor: {
        Args: { p_actor_id: string };
        Returns: boolean;
      };
      mark_beta_company_invite_delivery: {
        Args: { p_invite_id: string; p_delivery_status: string };
        Returns: boolean;
      };
      begin_beta_company_onboarding: {
        Args: {
          p_token_hash: string;
          p_admin_name: string;
          p_company_name: string;
          p_company_slug: string;
          p_primary_color: string;
          p_accent_color: string;
          p_copy_catalog: boolean;
          p_source_catalog_organization_id: string;
        };
        Returns: Json;
      };
      complete_beta_company_onboarding: {
        Args: { p_token_hash: string; p_auth_user_id: string };
        Returns: boolean;
      };
      resume_beta_company_onboarding: {
        Args: { p_invite_id: string; p_actor_id: string };
        Returns: boolean;
      };
      revoke_beta_company_invite: {
        Args: { p_invite_id: string; p_actor_id: string };
        Returns: boolean;
      };
      activate_beta_company: {
        Args: { p_organization_id: string; p_actor_id: string };
        Returns: boolean;
      };
      create_booking_from_request: {
        Args: {
          p_organization_id: string;
          p_request_id: string;
          p_owner_id: string;
          p_scheduled_at: string | null;
          p_scheduled_ends_at: string | null;
        };
        Returns: string;
      };
      create_public_booking_with_jobs: {
        Args: {
          p_request_id: string;
          p_organization_id: string;
          p_owner_id: string;
          p_street_address: string;
          p_city: string;
          p_postal_code: string;
          p_unit_number: string;
          p_scheduled_at: string;
          p_square_footage: number | null;
          p_is_vacant: "vacant" | "occupied" | "partial" | null;
          p_include_basement: boolean | null;
          p_client_notes: string;
          p_service_item_ids: string[];
          p_add_on_item_ids: string[];
          p_admin_notification_email: string | null;
          p_app_url: string;
        };
        Returns: Json;
      };
      create_public_booking_with_jobs_catalog_v1: {
        Args: {
          p_request_id: string;
          p_organization_id: string;
          p_owner_id: string;
          p_street_address: string;
          p_city: string;
          p_postal_code: string;
          p_unit_number: string;
          p_scheduled_at: string;
          p_square_footage: number | null;
          p_is_vacant: "vacant" | "occupied" | "partial" | null;
          p_include_basement: boolean | null;
          p_client_notes: string;
          p_service_item_ids: string[];
          p_add_on_item_ids: string[];
          p_admin_notification_email: string | null;
          p_app_url: string;
        };
        Returns: Json;
      };
      create_public_booking_with_jobs_v2: {
        Args: Database["public"]["Functions"]["create_public_booking_with_jobs"]["Args"] & { p_quote_policy_version: string };
        Returns: Json;
      };
      current_booking_quote_policy: { Args: Record<string, never>; Returns: string };
      claim_integration_job: {
        Args: {
          p_organization_id: string;
          p_booking_id: string;
          p_job_type: string;
          p_worker_id: string;
          p_lease_token: string;
        };
        Returns: Json;
      };
      finish_integration_job: {
        Args: {
          p_organization_id: string;
          p_job_id: string;
          p_lease_token: string;
          p_status: string;
          p_provider_external_id: string;
          p_provider_result: Json;
          p_error_code: string;
          p_error_message: string;
          p_next_attempt_at: string | null;
        };
        Returns: boolean;
      };
      list_due_integration_jobs: {
        Args: {
          p_limit: number;
          p_dispatch_not_before: string;
        };
        Returns: Array<{
          organization_id: string;
          booking_id: string;
          job_type: string;
        }>;
      };
      reconcile_integration_job: {
        Args: {
          p_organization_id: string;
          p_job_id: string;
          p_category: string;
          p_note: string;
        };
        Returns: boolean;
      };
      quarantine_unbooked_realtor: {
        Args: {
          p_user_id: string;
          p_property_id: string | null;
          p_provisioning_id: string;
        };
        Returns: "quarantined" | "retained";
      };
      consume_auth_recovery_grant: {
        Args: { p_jti_hash: string; p_user_id: string };
        Returns: boolean;
      };
      bootstrap_first_company_owner: {
        Args: {
          p_invitation_id: string;
          p_user_id: string;
          p_email: string;
          p_full_name: string;
          p_company_name: string;
          p_company_slug: string;
          p_primary_color: string;
          p_accent_color: string;
        };
        Returns: undefined;
      };
    };
    Enums: {
      user_role: UserRole;
      booking_status: BookingStatus;
      deliverable_type: DeliverableType;
      deliverable_source: DeliverableSource;
      booking_request_status: BookingRequestStatus;
      catalog_item_kind: CatalogItemKind;
    };
    CompositeTypes: Record<string, never>;
  };
}


export type BookingVendorInviteRow = {
  id: string;
  organization_id: string;
  booking_id: string;
  email: string;
  name: string;
  logo_url: string | null;
  instructions: string;
  removed: boolean;
  calendar_connection_id: number | null;
  calendar_id: string | null;
  google_event_id: string | null;
  sent_fingerprint: string | null;
  lease_until: string | null;
};
