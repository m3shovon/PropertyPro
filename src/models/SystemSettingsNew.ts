import mongoose, { Schema, Document, Model } from "mongoose";
import {
  STORAGE_PROVIDERS,
  type StoredStorageProvider,
} from "@/lib/storage/types";

/**
 * File-storage provider as stored. Includes the legacy `"local"` value so a
 * pre-3.1 document still type-checks; it is not offered in the admin.
 */
type StorageProviderSetting = StoredStorageProvider;

/**
 * One backend's credentials. Which fields matter depends on the provider —
 * R2 uses accountId, MinIO uses endpoint, S3/Spaces use region.
 */
type StorageCredentialBlock = {
  accountId?: string;
  endpoint?: string;
  region?: string;
  bucketName?: string;
  accessKeyId?: string;
  secretAccessKey?: string; // Should be encrypted
  publicUrl?: string;
};

// ---------------------------------------------------------------------------
// Public marketing site (CMS) — stored row shapes
//
// Every field is optional and nothing here is trusted: resolvePublicSiteConfig()
// in lib/public-site/content.ts is the only reader, and it rebuilds a complete
// config from whatever (if anything) survived. Same deal as the
// propertyConfiguration section further down.
//
// Written out by hand instead of reusing PublicSiteConfig because that module
// also owns the icon registry and imports lucide-react — a mongoose model has
// no business dragging a component library in behind it. They stay assignable
// FROM PublicSiteConfig (every field widened, never narrowed), so the API can
// store a resolved config without a cast.
// ---------------------------------------------------------------------------

type PublicSiteStoredSeo = {
  title?: string;
  description?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
};

type PublicSiteStoredLink = { label?: string; href?: string };

type PublicSiteStoredLabelValue = { label?: string; value?: string };

type PublicSiteStoredIconCard = {
  icon?: string;
  title?: string;
  body?: string;
};

type PublicSiteStoredStep = {
  eyebrow?: string;
  num?: string;
  title?: string;
  body?: string;
  image?: string;
};

type PublicSiteStoredFaqCategory = {
  id?: string;
  label?: string;
  items?: Array<{ q?: string; a?: string }>;
};

type PublicSiteStoredContactMethod = {
  icon?: string;
  title?: string;
  value?: string;
  href?: string;
  note?: string;
};

type PublicSiteStoredSocialLink = {
  icon?: string;
  label?: string;
  href?: string;
};

// System Settings Interface
export interface ISystemSettingsNew extends Document {
  // Branding Settings
  branding: {
    companyName: string;
    logo?: string; // URL to uploaded logo
    favicon?: string; // URL to uploaded favicon
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    footerText?: string;
    customCSS?: string;
  };

  // Email Configuration
  email: {
    enabled: boolean; // When true, use these DB SMTP settings instead of env vars
    smtpHost?: string;
    smtpPort: number;
    smtpUser?: string;
    smtpPassword?: string; // Should be encrypted
    fromEmail?: string;
    fromName?: string;
    adminEmail?: string; // Notification/contact address used as Reply-To
    encryption: "none" | "tls" | "ssl";
    testMode: boolean;
    dailyLimit: number;
  };

  // Payment Configuration
  payment: {
    stripePublishableKey?: string;
    stripeSecretKey?: string; // Should be encrypted
    paypalClientId?: string;
    paypalClientSecret?: string; // Should be encrypted
    currency: string;
    taxRate: number;
    processingFee: number;
    allowedPaymentMethods: string[];
  };

  // Payment Gateway Credentials (DB-first, env-fallback). Field keys mirror
  // the gateway registry in src/lib/payments/gateway-registry.ts. When a
  // gateway is `enabled`, these credentials override the environment variables.
  paymentGateways: {
    defaultProvider: string; // which gateway charges by default
    stripe: {
      enabled: boolean;
      publishableKey?: string;
      secretKey?: string; // Should be encrypted
      webhookSecret?: string; // Should be encrypted
    };
    paypal: {
      enabled: boolean;
      mode?: string; // "sandbox" | "live"
      clientId?: string;
      clientSecret?: string; // Should be encrypted
      webhookId?: string;
    };
    razorpay: {
      enabled: boolean;
      keyId?: string;
      keySecret?: string; // Should be encrypted
      webhookSecret?: string; // Should be encrypted
    };
    paystack: {
      enabled: boolean;
      publicKey?: string;
      secretKey?: string; // Should be encrypted
    };
  };

  // Security Configuration
  security: {
    requireEmailVerification: boolean;
    passwordMinLength: number;
    sessionTimeout: number; // in minutes
    maxLoginAttempts: number;
    enableTwoFactor: boolean;
    allowedDomains: string[];
    ipWhitelist: string[];
    enableRateLimiting: boolean;
    rateLimitRequests: number;
    rateLimitWindow: number; // in minutes
  };

  // Maintenance Settings
  maintenance: {
    enabled: boolean;
    message?: string;
    allowedIps: string[];
    scheduledStart?: Date;
    scheduledEnd?: Date;
    showCountdown: boolean;
  };

  // Integration Settings
  integrations: {
    /**
     * Which map provider renders the public listing maps and backs the
     * address autocomplete in the property form.
     *
     * Replaces the never-wired `googleMaps` block. Deliberately not
     * public-site-only config: the same choice drives the dashboard's address
     * search, which is why it is reachable from both settings screens.
     */
    maps: {
      /**
       * "leaflet"  - OpenStreetMap tiles, no key, no billing account.
       * "google"   - Maps JavaScript API; needs a key AND a Google Cloud
       *              billing account, so it can never be the default.
       * "disabled" - No maps anywhere; the pages keep their static artwork.
       */
      provider: "leaflet" | "google" | "disabled";
      /** Browser key. Public by design — restrict it by HTTP referrer. */
      googleApiKey?: string;
    };
    /**
     * Pre-3.1 home for Cloudflare R2 credentials. Read as a fallback so an
     * install that has not run `pnpm db:migrate-storage-providers` keeps
     * working; new writes go to `storage.r2` below.
     */
    r2?: {
      enabled?: boolean;
      accountId?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      bucketName?: string;
      publicUrl?: string;
    };
    /**
     * Active file-storage backend, plus one credential block per provider so
     * switching backends and switching back does not lose what was typed.
     * `"local"` is a legacy value from a pre-3.1 install: it is no longer
     * selectable and accepts no new uploads, but still resolves so files
     * already on disk stay reachable.
     */
    storage: {
      provider: StorageProviderSetting;
      maxFileSizeMB: number;
      r2?: StorageCredentialBlock;
      s3?: StorageCredentialBlock;
      digitalocean?: StorageCredentialBlock;
      minio?: StorageCredentialBlock;
    };
    analytics: {
      enabled: boolean;
      googleAnalyticsId?: string;
      trackingEnabled: boolean;
    };
  };

  // Application Settings
  application: {
    siteName: string;
    siteUrl: string;
    timezone: string;
    language: string;
    dateFormat: string;
    timeFormat: string;
    maxFileSize: number; // in MB
    allowedFileTypes: string[];
    enableRegistration: boolean;
    requireInvitation: boolean;
    defaultUserRole: string;
  };

  // Notification Settings
  notifications: {
    enableEmailNotifications: boolean;
    enableSMSNotifications: boolean;
    enablePushNotifications: boolean;
    defaultNotificationSettings: {
      email: boolean;
      sms: boolean;
      push: boolean;
    };
    retentionDays: number;
  };

  /**
   * Admin-owned policy for AUTOMATED outbound notifications (rent reminders,
   * overdue notices, lease-expiry notices).
   *
   * This is the authority: the dispatcher reads it on every run, and a tenant's
   * own TenantNotificationSettings may only NARROW what the admin allows, never
   * widen it. Everything here used to be hardcoded inside
   * lib/notification-automation.ts, where an in-process timer re-sent the same
   * overdue notice every single day with no record of what had already gone out.
   */
  notificationPolicy: {
    /** Master kill switch for every automated (non user-triggered) email. */
    automatedEmailsEnabled: boolean;
    /** Log what would be sent without handing anything to SMTP. */
    dryRun: boolean;
    /** One email per tenant per run listing all their items, not one per invoice. */
    batchPerRecipient: boolean;
    /** Tenants may switch their own notices off; they can never switch them on. */
    allowTenantOptOut: boolean;
    /** Skip notices for balances at or below this amount. */
    minimumBalance: number;
    /** Hard ceiling on emails per dispatcher run — blast radius limit. */
    maxEmailsPerRun: number;
    /**
     * How late a scheduled notice may still be sent, in hours. A notice whose
     * slot is older than this is dropped, never queued — this is what stops a
     * cron that was down for two weeks from blasting a fortnight of backlog.
     */
    backfillGraceHours: number;
    /** Notices are held outside this window in the recipient's timezone. */
    quietHours: {
      enabled: boolean;
      start: string; // "HH:MM"
      end: string; // "HH:MM"
    };
    /** Fallback timezone when neither the tenant nor the app has one set. */
    defaultTimezone: string;
    rentReminders: {
      enabled: boolean;
      /** Days before the due date to remind, e.g. [7, 3, 1]. */
      daysBefore: number[];
    };
    overdueNotices: {
      enabled: boolean;
      /** Wait this many days past the due date before the first notice. */
      startAfterDays: number;
      /** Then repeat every N days. */
      repeatEveryDays: number;
      /** Stop after this many notices for a given invoice. 0 = never stop. */
      maxNotices: number;
    };
    leaseExpiry: {
      enabled: boolean;
      daysBefore: number[];
      notifyStaff: boolean;
    };
  };

  // Backup & Data Settings
  backup: {
    enabled: boolean;
    frequency: "daily" | "weekly" | "monthly";
    retentionDays: number;
    includeFiles: boolean;
    encryptBackups: boolean;
    storageProvider: "local" | "aws" | "google" | "azure";
    storageConfig?: any;
  };

  // Properties module configuration (types/amenities/unit defaults). The
  // stored shape is intentionally loose — every reader resolves it through
  // resolvePropertyConfiguration() in lib/properties/property-config.ts,
  // which guarantees built-ins exist and at least one type stays enabled.
  propertyConfiguration?: {
    propertyTypes?: Array<{
      value: string;
      label: string;
      builtIn?: boolean;
      enabled?: boolean;
    }>;
    unitTypes?: Array<{
      value: string;
      label: string;
      builtIn?: boolean;
      enabled?: boolean;
    }>;
    amenities?: Array<{ name: string; category: string }>;
    unitDefaults?: {
      unitType?: string;
      bedrooms?: number;
      bathrooms?: number;
      squareFootage?: number;
      rentAmount?: number;
      securityDeposit?: number;
    };
    defaultCountry?: string;
  };

  // Public marketing site: which of the public pages are switched on, where a
  // visitor goes when one is off, and every string those pages render. Owned
  // by /dashboard/public-site, resolved on read through
  // resolvePublicSiteConfig() in lib/public-site/content.ts.
  //
  // createDefaultSettings() deliberately does NOT seed this section. An unset
  // publicSite resolves to DEFAULT_PUBLIC_SITE_CONFIG, which is a verbatim
  // transcription of the marketing site as it shipped — so a fresh install
  // renders exactly what it rendered before the module existed. Seeding it
  // would freeze today's copy into the row and strand every future default.
  publicSite?: {
    enabled?: boolean;
    redirectPath?: string;
    signedInRedirectPath?: string;
    pages?: {
      home?: { enabled?: boolean };
      properties?: { enabled?: boolean };
      propertyDetail?: { enabled?: boolean };
      contact?: { enabled?: boolean };
    };
    brand?: { wordmark?: string; logo?: string; tagline?: string };
    nav?: {
      links?: PublicSiteStoredLink[];
      signInLabel?: string;
      signInLabelShort?: string;
      dashboardLabel?: string;
    };
    footer?: {
      tagline?: string;
      navHeading?: string;
      legalHeading?: string;
      legalLinks?: string[];
      copyright?: string;
      socialLinks?: PublicSiteStoredSocialLink[];
    };
    home?: {
      seo?: PublicSiteStoredSeo;
      hero?: {
        title?: string;
        subtitle?: string;
        image?: string;
        searchContext?: PublicSiteStoredLabelValue[];
        bedsLabel?: string;
        searchLabel?: string;
      };
      listings?: { heading?: string; count?: number; ctaLabel?: string };
      features?: { items?: PublicSiteStoredIconCard[] };
      howItWorks?: {
        heading?: string;
        eyebrow?: string;
        steps?: PublicSiteStoredStep[];
      };
      faq?: {
        heading?: string;
        eyebrow?: string;
        categories?: PublicSiteStoredFaqCategory[];
      };
    };
    properties?: {
      seo?: PublicSiteStoredSeo;
      heading?: string;
      subheading?: string;
      emptyHeading?: string;
      emptyBody?: string;
    };
    propertyDetail?: {
      seo?: PublicSiteStoredSeo;
      unitsHeading?: string;
      nearbyHeading?: string;
      ctaLabel?: string;
    };
    contact?: {
      seo?: PublicSiteStoredSeo;
      heading?: string;
      subtitle?: string;
      methods?: PublicSiteStoredContactMethod[];
      form?: {
        heading?: string;
        subheading?: string;
        submitLabel?: string;
        successMessage?: string;
      };
    };
  };

  // Metadata
  isActive: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;

  updateSettings(
    settingsData: Partial<ISystemSettingsNew>
  ): Promise<ISystemSettingsNew>;
  enableMaintenance(
    message?: string,
    allowedIps?: string[]
  ): Promise<ISystemSettingsNew>;
  disableMaintenance(): Promise<ISystemSettingsNew>;
}

interface ISystemSettingsNewModel extends Model<ISystemSettingsNew> {
  getSettings(): Promise<ISystemSettingsNew | null>;
  createDefaultSettings(): Promise<ISystemSettingsNew>;
}

// Property configuration sub-schemas (no _ids — pure value lists)
const configurableTypeOptionSchema = new Schema(
  {
    value: { type: String, trim: true, lowercase: true, maxlength: 30 },
    label: { type: String, trim: true, maxlength: 50 },
    builtIn: { type: Boolean, default: false },
    enabled: { type: Boolean, default: true },
  },
  { _id: false }
);

const configurableAmenitySchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 100 },
    category: { type: String, trim: true, maxlength: 50 },
  },
  { _id: false }
);

// Public marketing site sub-schemas. The content tree is deep and array-heavy,
// so the repeated rows get named schemas instead of being spelled out inline
// five times over. None of them carry an _id: they are value rows the admin
// rewrites wholesale, not documents anything links to.
//
// The ceiling mirrors PUBLIC_SITE_LIMITS.textLength. It is repeated rather
// than imported for the same reason the stored types above are hand-written —
// that module pulls in lucide-react. The API's zod schema enforces the same
// number before anything reaches here, so this is a backstop for a row edited
// straight in the database, not the primary guard.
const PUBLIC_SITE_TEXT_MAX = 4000;

/** Every string in this tree is marketing copy with the same ceiling. */
const publicSiteText = () => ({
  type: String,
  trim: true,
  maxlength: PUBLIC_SITE_TEXT_MAX,
});

const publicSitePageToggleSchema = new Schema(
  { enabled: { type: Boolean } },
  { _id: false }
);

const publicSiteSeoSchema = new Schema(
  {
    title: publicSiteText(),
    description: publicSiteText(),
    ogTitle: publicSiteText(),
    ogDescription: publicSiteText(),
    ogImage: publicSiteText(),
  },
  { _id: false }
);

const publicSiteLinkSchema = new Schema(
  { label: publicSiteText(), href: publicSiteText() },
  { _id: false }
);

const publicSiteIconCardSchema = new Schema(
  { icon: publicSiteText(), title: publicSiteText(), body: publicSiteText() },
  { _id: false }
);

const publicSiteSocialLinkSchema = new Schema(
  { icon: publicSiteText(), label: publicSiteText(), href: publicSiteText() },
  { _id: false }
);

const publicSiteStepSchema = new Schema(
  {
    eyebrow: publicSiteText(),
    num: publicSiteText(),
    title: publicSiteText(),
    body: publicSiteText(),
    image: publicSiteText(),
  },
  { _id: false }
);

const publicSiteFaqItemSchema = new Schema(
  { q: publicSiteText(), a: publicSiteText() },
  { _id: false }
);

// `id: false` on top of `_id: false`: the row has a real `id` field (the slug
// the filter chips and the accordion key off), and mongoose's default `id`
// virtual would shadow it on every read.
const publicSiteFaqCategorySchema = new Schema(
  {
    id: publicSiteText(),
    label: publicSiteText(),
    items: { type: [publicSiteFaqItemSchema], default: undefined },
  },
  { _id: false, id: false }
);

const publicSiteContactMethodSchema = new Schema(
  {
    icon: publicSiteText(),
    title: publicSiteText(),
    value: publicSiteText(),
    href: publicSiteText(),
    note: publicSiteText(),
  },
  { _id: false }
);

// System Settings Schema
/**
 * Credentials for one storage backend. `_id: false` because these are plain
 * value objects, not sub-documents anyone addresses individually.
 */
const storageCredentialSchema = new Schema<StorageCredentialBlock>(
  {
    accountId: { type: String },
    endpoint: { type: String },
    region: { type: String },
    bucketName: { type: String },
    accessKeyId: { type: String },
    secretAccessKey: { type: String }, // Should be encrypted
    publicUrl: { type: String },
  },
  { _id: false }
);

const systemSettingsNewSchema = new Schema<
  ISystemSettingsNew,
  ISystemSettingsNewModel
>(
  {
    // Branding Settings
    branding: {
      companyName: { type: String, default: "PropertyPro" },
      logo: { type: String }, // URL to uploaded logo
      favicon: { type: String }, // URL to uploaded favicon
      primaryColor: { type: String, default: "#3b82f6" },
      secondaryColor: { type: String, default: "#64748b" },
      accentColor: { type: String, default: "#06b6d4" },
      footerText: { type: String },
      customCSS: { type: String, maxlength: 50000 },
    },

    // Email Configuration
    email: {
      enabled: { type: Boolean, default: false },
      smtpHost: { type: String },
      smtpPort: { type: Number, default: 587 },
      smtpUser: { type: String },
      smtpPassword: { type: String }, // Should be encrypted
      fromEmail: { type: String },
      fromName: { type: String },
      adminEmail: { type: String },
      encryption: {
        type: String,
        enum: ["none", "tls", "ssl"],
        default: "tls",
      },
      testMode: { type: Boolean, default: true },
      dailyLimit: { type: Number, default: 1000 },
    },

    // Payment Configuration
    payment: {
      stripePublishableKey: { type: String },
      stripeSecretKey: { type: String }, // Should be encrypted
      paypalClientId: { type: String },
      paypalClientSecret: { type: String }, // Should be encrypted
      currency: { type: String, default: "USD" },
      taxRate: { type: Number, default: 0, min: 0, max: 100 },
      processingFee: { type: Number, default: 0, min: 0 },
      allowedPaymentMethods: [{ type: String }],
    },

    // Payment Gateway Credentials (DB-first, env-fallback)
    paymentGateways: {
      defaultProvider: { type: String, default: "stripe" },
      stripe: {
        enabled: { type: Boolean, default: false },
        publishableKey: { type: String },
        secretKey: { type: String }, // Should be encrypted
        webhookSecret: { type: String }, // Should be encrypted
      },
      paypal: {
        enabled: { type: Boolean, default: false },
        mode: { type: String, default: "sandbox" },
        clientId: { type: String },
        clientSecret: { type: String }, // Should be encrypted
        webhookId: { type: String },
      },
      razorpay: {
        enabled: { type: Boolean, default: false },
        keyId: { type: String },
        keySecret: { type: String }, // Should be encrypted
        webhookSecret: { type: String }, // Should be encrypted
      },
      paystack: {
        enabled: { type: Boolean, default: false },
        publicKey: { type: String },
        secretKey: { type: String }, // Should be encrypted
      },
    },

    // Security Configuration
    security: {
      requireEmailVerification: { type: Boolean, default: true },
      passwordMinLength: { type: Number, default: 8, min: 6, max: 50 },
      sessionTimeout: { type: Number, default: 60, min: 15, max: 1440 },
      maxLoginAttempts: { type: Number, default: 5, min: 3, max: 20 },
      enableTwoFactor: { type: Boolean, default: false },
      allowedDomains: [{ type: String }],
      ipWhitelist: [{ type: String }],
      enableRateLimiting: { type: Boolean, default: true },
      rateLimitRequests: { type: Number, default: 100 },
      rateLimitWindow: { type: Number, default: 15 },
    },

    // Maintenance Settings
    maintenance: {
      enabled: { type: Boolean, default: false },
      message: { type: String },
      allowedIps: [{ type: String }],
      scheduledStart: { type: Date },
      scheduledEnd: { type: Date },
      showCountdown: { type: Boolean, default: true },
    },

    // Integration Settings
    integrations: {
      maps: {
        provider: {
          type: String,
          enum: ["leaflet", "google", "disabled"],
          // Leaflet is the only provider that works on a fresh install with
          // no account, no key and no credit card — so it is what a new
          // install gets.
          default: "leaflet",
        },
        googleApiKey: { type: String },
      },
      // Pre-3.1 home for R2 credentials. Kept readable so installs that have
      // not run `pnpm db:migrate-storage-providers` keep working; the resolver
      // and settings API fall back to it, and new writes go to storage.r2.
      r2: {
        enabled: { type: Boolean, default: false },
        accountId: { type: String },
        accessKeyId: { type: String },
        secretAccessKey: { type: String }, // Should be encrypted
        bucketName: { type: String },
        publicUrl: { type: String },
      },
      storage: {
        provider: {
          type: String,
          // "local" is accepted but not selectable: a pre-3.1 install may
          // still hold it, and rejecting it would fail validation on save.
          enum: [...STORAGE_PROVIDERS, "local"],
          // Cloudflare R2 is the recommended backend and what a fresh install
          // is pointed at; it just needs credentials before it can be used.
          default: "cloudflare_r2",
        },
        maxFileSizeMB: { type: Number, default: 10 },
        r2: { type: storageCredentialSchema, default: () => ({}) },
        s3: { type: storageCredentialSchema, default: () => ({}) },
        digitalocean: { type: storageCredentialSchema, default: () => ({}) },
        minio: { type: storageCredentialSchema, default: () => ({}) },
        cloudinary: { type: storageCredentialSchema, default: () => ({}) },
      },
      analytics: {
        enabled: { type: Boolean, default: false },
        googleAnalyticsId: { type: String },
        trackingEnabled: { type: Boolean, default: false },
      },
    },

    // Application Settings
    application: {
      siteName: { type: String, default: "PropertyPro" },
      siteUrl: { type: String, default: "http://localhost:3000" },
      timezone: { type: String, default: "America/New_York" },
      language: { type: String, default: "en" },
      dateFormat: { type: String, default: "MM/DD/YYYY" },
      timeFormat: { type: String, default: "12h" },
      maxFileSize: { type: Number, default: 10 }, // in MB
      allowedFileTypes: {
        type: [String],
        default: ["jpg", "jpeg", "png", "gif", "pdf", "doc", "docx"],
      },
      enableRegistration: { type: Boolean, default: true },
      requireInvitation: { type: Boolean, default: false },
      defaultUserRole: { type: String, default: "tenant" },
    },

    // Notification Settings
    notifications: {
      enableEmailNotifications: { type: Boolean, default: true },
      enableSMSNotifications: { type: Boolean, default: false },
      enablePushNotifications: { type: Boolean, default: true },
      defaultNotificationSettings: {
        email: { type: Boolean, default: true },
        sms: { type: Boolean, default: false },
        push: { type: Boolean, default: true },
      },
      retentionDays: { type: Number, default: 90 },
    },

    // Admin-owned automated-notification policy. Readers must go through
    // resolveNotificationPolicy() in lib/notifications/policy.ts rather than
    // reading these paths directly: installs created before this block existed
    // have it missing entirely, and the resolver supplies the same defaults.
    notificationPolicy: {
      automatedEmailsEnabled: { type: Boolean, default: true },
      dryRun: { type: Boolean, default: false },
      batchPerRecipient: { type: Boolean, default: true },
      allowTenantOptOut: { type: Boolean, default: true },
      minimumBalance: { type: Number, default: 1, min: 0 },
      maxEmailsPerRun: { type: Number, default: 200, min: 1, max: 5000 },
      backfillGraceHours: { type: Number, default: 24, min: 1, max: 720 },
      quietHours: {
        enabled: { type: Boolean, default: true },
        start: { type: String, default: "21:00" },
        end: { type: String, default: "08:00" },
      },
      defaultTimezone: { type: String, default: "America/New_York" },
      rentReminders: {
        enabled: { type: Boolean, default: true },
        daysBefore: { type: [Number], default: [7, 3, 1] },
      },
      overdueNotices: {
        enabled: { type: Boolean, default: true },
        startAfterDays: { type: Number, default: 1, min: 0, max: 90 },
        repeatEveryDays: { type: Number, default: 7, min: 1, max: 90 },
        maxNotices: { type: Number, default: 4, min: 0, max: 50 },
      },
      leaseExpiry: {
        enabled: { type: Boolean, default: true },
        daysBefore: { type: [Number], default: [90, 60, 30, 14, 7] },
        notifyStaff: { type: Boolean, default: true },
      },
    },

    // Backup & Data Settings
    backup: {
      enabled: { type: Boolean, default: false },
      frequency: {
        type: String,
        enum: ["daily", "weekly", "monthly"],
        default: "weekly",
      },
      retentionDays: { type: Number, default: 30 },
      includeFiles: { type: Boolean, default: true },
      encryptBackups: { type: Boolean, default: true },
      storageProvider: {
        type: String,
        enum: ["local", "aws", "google", "azure"],
        default: "local",
      },
      storageConfig: { type: Schema.Types.Mixed },
    },

    // Properties module configuration. Arrays default to undefined so
    // "never configured" (resolve applies built-in defaults) stays
    // distinguishable from an admin's explicit empty list (amenities).
    propertyConfiguration: {
      propertyTypes: {
        type: [configurableTypeOptionSchema],
        default: undefined,
      },
      unitTypes: {
        type: [configurableTypeOptionSchema],
        default: undefined,
      },
      amenities: {
        type: [configurableAmenitySchema],
        default: undefined,
      },
      unitDefaults: {
        unitType: { type: String, trim: true, lowercase: true, maxlength: 30 },
        bedrooms: { type: Number, min: 0, max: 20 },
        bathrooms: { type: Number, min: 0, max: 20 },
        squareFootage: { type: Number, min: 50, max: 50000 },
        rentAmount: { type: Number, min: 0, max: 100000 },
        securityDeposit: { type: Number, min: 0, max: 50000 },
      },
      defaultCountry: { type: String, trim: true, maxlength: 100 },
    },

    // Public marketing site content + page switches. Nothing here carries a
    // default, including the booleans: an absent value means "never
    // configured" and resolves to what the site shipped with, which is the
    // only way a stored `false` can be told apart from an unset toggle.
    // Arrays default to undefined for the same reason as
    // propertyConfiguration above — an admin who deletes every FAQ category
    // has to end up with none, not with the defaults back.
    publicSite: {
      enabled: { type: Boolean },
      redirectPath: publicSiteText(),
      signedInRedirectPath: publicSiteText(),
      pages: {
        home: { type: publicSitePageToggleSchema, default: undefined },
        properties: { type: publicSitePageToggleSchema, default: undefined },
        propertyDetail: {
          type: publicSitePageToggleSchema,
          default: undefined,
        },
        contact: { type: publicSitePageToggleSchema, default: undefined },
      },
      brand: {
        wordmark: publicSiteText(),
        logo: publicSiteText(),
        tagline: publicSiteText(),
      },
      nav: {
        links: { type: [publicSiteLinkSchema], default: undefined },
        signInLabel: publicSiteText(),
        signInLabelShort: publicSiteText(),
        dashboardLabel: publicSiteText(),
      },
      footer: {
        tagline: publicSiteText(),
        navHeading: publicSiteText(),
        legalHeading: publicSiteText(),
        legalLinks: { type: [String], default: undefined },
        copyright: publicSiteText(),
        socialLinks: { type: [publicSiteSocialLinkSchema], default: undefined },
      },
      home: {
        seo: { type: publicSiteSeoSchema, default: undefined },
        hero: {
          title: publicSiteText(),
          subtitle: publicSiteText(),
          image: publicSiteText(),
          locationLabel: publicSiteText(),
          locationPlaceholder: publicSiteText(),
          priceLabel: publicSiteText(),
          anyPriceLabel: publicSiteText(),
          bedsLabel: publicSiteText(),
          anyBedsLabel: publicSiteText(),
          searchLabel: publicSiteText(),
        },
        listings: {
          heading: publicSiteText(),
          count: { type: Number, min: 1, max: 24 },
          ctaLabel: publicSiteText(),
        },
        features: {
          items: { type: [publicSiteIconCardSchema], default: undefined },
        },
        howItWorks: {
          heading: publicSiteText(),
          eyebrow: publicSiteText(),
          steps: { type: [publicSiteStepSchema], default: undefined },
        },
        faq: {
          heading: publicSiteText(),
          eyebrow: publicSiteText(),
          categories: {
            type: [publicSiteFaqCategorySchema],
            default: undefined,
          },
        },
      },
      properties: {
        seo: { type: publicSiteSeoSchema, default: undefined },
        heading: publicSiteText(),
        subheading: publicSiteText(),
        emptyHeading: publicSiteText(),
        emptyBody: publicSiteText(),
      },
      propertyDetail: {
        seo: { type: publicSiteSeoSchema, default: undefined },
        unitsHeading: publicSiteText(),
        nearbyHeading: publicSiteText(),
        ctaLabel: publicSiteText(),
      },
      contact: {
        seo: { type: publicSiteSeoSchema, default: undefined },
        heading: publicSiteText(),
        subtitle: publicSiteText(),
        methods: { type: [publicSiteContactMethodSchema], default: undefined },
        form: {
          heading: publicSiteText(),
          subheading: publicSiteText(),
          submitLabel: publicSiteText(),
          successMessage: publicSiteText(),
        },
      },
    },

    // Metadata
    isActive: { type: Boolean, default: true },
    version: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  {
    timestamps: true,
    collection: "system_settings_new",
  }
);

// Indexes
systemSettingsNewSchema.index({ isActive: 1 });
systemSettingsNewSchema.index({ version: -1 });
systemSettingsNewSchema.index({ createdAt: -1 });

// Instance Methods
systemSettingsNewSchema.methods.updateSettings = function (
  settingsData: Partial<ISystemSettingsNew>
) {
  Object.assign(this, settingsData);
  this.version += 1;
  this.updatedAt = new Date();
  return this.save();
};

systemSettingsNewSchema.methods.enableMaintenance = function (
  message?: string,
  allowedIps?: string[]
) {
  this.maintenance.enabled = true;
  if (message) this.maintenance.message = message;
  if (allowedIps) this.maintenance.allowedIps = allowedIps;
  return this.save();
};

systemSettingsNewSchema.methods.disableMaintenance = function () {
  this.maintenance.enabled = false;
  this.maintenance.message = undefined;
  return this.save();
};

// Static Methods
systemSettingsNewSchema.statics.getSettings = function () {
  return this.findOne({ isActive: true }).sort({ version: -1 });
};

systemSettingsNewSchema.statics.createDefaultSettings = function () {
  return this.create({
    branding: {
      companyName: "PropertyPro",
      primaryColor: "#3b82f6",
      secondaryColor: "#64748b",
      accentColor: "#06b6d4",
    },
    email: {
      enabled: false,
      smtpPort: 587,
      encryption: "tls",
      testMode: true,
      dailyLimit: 1000,
    },
    payment: {
      currency: "USD",
      taxRate: 0,
      processingFee: 0,
      allowedPaymentMethods: ["card", "bank_transfer"],
    },
    paymentGateways: {
      defaultProvider: "stripe",
      stripe: { enabled: false },
      paypal: { enabled: false, mode: "sandbox" },
      razorpay: { enabled: false },
      paystack: { enabled: false },
    },
    security: {
      requireEmailVerification: true,
      passwordMinLength: 8,
      sessionTimeout: 60,
      maxLoginAttempts: 5,
      enableTwoFactor: false,
      enableRateLimiting: true,
      rateLimitRequests: 100,
      rateLimitWindow: 15,
    },
    maintenance: {
      enabled: false,
      showCountdown: true,
    },
    application: {
      siteName: "PropertyPro",
      siteUrl: "http://localhost:3000",
      timezone: "America/New_York",
      language: "en",
      dateFormat: "MM/DD/YYYY",
      timeFormat: "12h",
      maxFileSize: 10,
      allowedFileTypes: ["jpg", "jpeg", "png", "gif", "pdf", "doc", "docx"],
      enableRegistration: true,
      requireInvitation: false,
      defaultUserRole: "tenant",
    },
    notifications: {
      enableEmailNotifications: true,
      enableSMSNotifications: false,
      enablePushNotifications: true,
      defaultNotificationSettings: {
        email: true,
        sms: false,
        push: true,
      },
      retentionDays: 90,
    },
    notificationPolicy: {
      automatedEmailsEnabled: true,
      dryRun: false,
      batchPerRecipient: true,
      allowTenantOptOut: true,
      minimumBalance: 1,
      maxEmailsPerRun: 200,
      backfillGraceHours: 24,
      quietHours: { enabled: true, start: "21:00", end: "08:00" },
      defaultTimezone: "America/New_York",
      rentReminders: { enabled: true, daysBefore: [7, 3, 1] },
      overdueNotices: {
        enabled: true,
        startAfterDays: 1,
        repeatEveryDays: 7,
        maxNotices: 4,
      },
      leaseExpiry: {
        enabled: true,
        daysBefore: [90, 60, 30, 14, 7],
        notifyStaff: true,
      },
    },
    backup: {
      enabled: false,
      frequency: "weekly",
      retentionDays: 30,
      includeFiles: true,
      encryptBackups: true,
      storageProvider: "local",
    },
  });
};

// Pre-save middleware
systemSettingsNewSchema.pre("save", function (next) {
  if (this.isModified() && !this.isNew) {
    this.version += 1;
  }
  next();
});

// Create and export the model with safer initialization
let SystemSettingsNew: ISystemSettingsNewModel;

try {
  // Try to get existing model first
  SystemSettingsNew = mongoose.model<
    ISystemSettingsNew,
    ISystemSettingsNewModel
  >("SystemSettingsNew");
} catch (error) {
  // Model doesn't exist, create it
  SystemSettingsNew = mongoose.model<
    ISystemSettingsNew,
    ISystemSettingsNewModel
  >(
    "SystemSettingsNew",
    systemSettingsNewSchema
  );
}

export default SystemSettingsNew;
