import { z } from "zod";
import { formatCurrency, formatDateShort, SUBSCRIPTION_CATEGORIES } from "./utils";
import { buildMerchantDedupKey } from "./sanitizer";

export interface NormalizedMerchant {
  canonicalName: string;
  category: string;
  isLikelySubscription: boolean;
  isVariableUtility: boolean;
  isKnownAnnual: boolean;
  supportEmail: string;
  confidence: number;
}

interface MerchantRule {
  pattern: RegExp;
  canonicalName: string;
  category: string;
  isLikelySubscription: boolean;
  isVariableUtility?: boolean;
  isKnownAnnual?: boolean;
  supportEmail?: string;
  confidence?: number;
}

/**
 * High-precision deterministic brand dictionary covering 80+ recurring SaaS/media/cloud/utility
 * merchants and explicit non-subscription retail/coffee/grocery/transport categories.
 */
const MERCHANT_RULES: MerchantRule[] = [
  // ---- Explicit Non-Subscriptions (checked first where ambiguous, e.g. AMZN MKTP vs AMAZON PRIME) ----
  {
    pattern: /\b(?:AMAZON\s*PRIME|AMZN\s*PRIME|PRIME\s*VIDEO|PRIME\s*MEMBERSHIP)\b/i,
    canonicalName: "Amazon Prime",
    category: "Shopping Membership",
    isLikelySubscription: true,
    isKnownAnnual: false,
    supportEmail: "cs-reply@amazon.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:AWS\.AMAZON|AMAZON\s*WEB\s*SERVICES|AWS\s*\*|AMZN\s*AWS)\b/i,
    canonicalName: "Amazon Web Services",
    category: "Developer Cloud",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "aws-receivables-support@amazon.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:AUDIBLE|AMZN\s*AUDIBLE)\b/i,
    canonicalName: "Audible",
    category: "News & Media",
    isLikelySubscription: true,
    supportEmail: "support@audible.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:AMZN\s*MKTP|AMAZON\.COM\s*\*|AMAZON\s*MKTPLACE|AMAZON\s*RETAIL)\b/i,
    canonicalName: "Amazon Marketplace",
    category: "Other",
    isLikelySubscription: false,
    confidence: 94,
  },
  {
    pattern: /\b(?:STARBUCKS|SBUX)\b/i,
    canonicalName: "Starbucks",
    category: "Other",
    isLikelySubscription: false,
    confidence: 98,
  },
  {
    pattern: /\b(?:BLUE\s*BOTTLE|DUNKIN|PEET'?S\s*COFFEE|PHILZ\s*COFFEE|COSTA\s*COFFEE)\b/i,
    canonicalName: "Coffee Shop",
    category: "Other",
    isLikelySubscription: false,
    confidence: 96,
  },
  {
    pattern: /\b(?:TRADER\s*JOE|WHOLE\s*FOODS|WHOLEFDS|SAFEWAY|KROGER|WEGMANS|ALDI|PUBLIX|TARGET\s*STORE|WALMART\s*STORE)\b/i,
    canonicalName: "Grocery & Retail",
    category: "Other",
    isLikelySubscription: false,
    confidence: 96,
  },
  {
    pattern: /\b(?:UBER\s*\*?\s*ONE|UBER\s*PASS)\b/i,
    canonicalName: "Uber One",
    category: "Shopping Membership",
    isLikelySubscription: true,
    supportEmail: "support@uber.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:UBER\s*\*?\s*(?:TRIP|EATS)|LYFT\s*\*?\s*RIDE|LYFT\s+COM)\b/i,
    canonicalName: "Uber",
    category: "Other",
    isLikelySubscription: false,
    confidence: 96,
  },
  {
    pattern: /\b(?:DASHPASS|DOORDASH\s*\*?\s*PASS)\b/i,
    canonicalName: "DoorDash DashPass",
    category: "Shopping Membership",
    isLikelySubscription: true,
    supportEmail: "support@doordash.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:DOORDASH|GRUBHUB|CHIPOTLE|SWEETGREEN|MCDONALD|PANERA|SHAKE\s*SHACK|CAVA\s*GRILL|CHICK-FIL-A)\b/i,
    canonicalName: "Dining",
    category: "Other",
    isLikelySubscription: false,
    confidence: 95,
  },
  {
    pattern: /\b(?:SHELL\s*OIL|CHEVRON|EXXON|MOBIL\s*GAS|BP\s*GAS)\b/i,
    canonicalName: "Fuel Station",
    category: "Other",
    isLikelySubscription: false,
    confidence: 96,
  },
  // ---- Indian Lifestyle & Quick Commerce (memberships first, then one-off orders) ----
  {
    pattern: /\b(?:SWIGGY\s*ONE|BUNDL.*ONE)\b/i,
    canonicalName: "Swiggy One",
    category: "Shopping Membership",
    isLikelySubscription: true,
    supportEmail: "support@swiggy.in",
    confidence: 97,
  },
  {
    pattern: /\b(?:ZOMATO\s*GOLD|ZOMATO\s*PRO)\b/i,
    canonicalName: "Zomato Gold",
    category: "Shopping Membership",
    isLikelySubscription: true,
    supportEmail: "support@zomato.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:TIMES\s*PRIME|TIMESPRIME)\b/i,
    canonicalName: "Times Prime",
    category: "Shopping Membership",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@timesprime.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:SWIGGY|ZOMATO|BLINKIT|ZEPTO|BIGBASKET|INSTAMART)\b/i,
    canonicalName: "Food & Quick Commerce",
    category: "Other",
    isLikelySubscription: false,
    confidence: 96,
  },

  // ---- Indian OTT & Video Streaming ----
  {
    pattern: /\b(?:JIOHOTSTAR|JIO\s*HOTSTAR|DISNEY\s*\*?\s*HOTSTAR|HOTSTAR)\b/i,
    canonicalName: "JioHotstar",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "hello@jiohotstar.com",
    confidence: 99,
  },
  {
    pattern: /\b(?:SONYLIV|SONY\s*LIV|CULVER\s*MAX)\b/i,
    canonicalName: "SonyLIV",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "customersupport@sonyliv.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:ZEE5|ZEE\s*ENTERTAINMENT)\b/i,
    canonicalName: "ZEE5",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "support.in@zee5.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:JIOCINEMA|JIO\s*CINEMA|VIACOM18)\b/i,
    canonicalName: "JioCinema",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "care@jiocinema.com",
    confidence: 97,
  },

  // ---- Indian Fitness & Wellness ----
  {
    pattern: /\b(?:CULT\.?FIT|CURE\.?FIT|CULTFIT)\b/i,
    canonicalName: "Cult.fit",
    category: "Fitness & Wellness",
    isLikelySubscription: true,
    supportEmail: "hello@cult.fit",
    confidence: 98,
  },

  // ---- Indian Telecom & Broadband ----
  {
    pattern: /\b(?:AIRTEL|BHARTI\s*AIRTEL|AIRTEL\s*FIBER|AIRTEL\s*BLACK)\b/i,
    canonicalName: "Airtel",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "121@airtel.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:JIOFIBER|JIO\s*FIBER|RELIANCE\s*JIO|JIO\s*POSTPAID)\b/i,
    canonicalName: "JioFiber",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "care@jio.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:VODAFONE\s*IDEA|MYVI|\bVI\s*(?:POSTPAID|RECHARGE|BILL))\b/i,
    canonicalName: "Vi (Vodafone Idea)",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "customercare@vodafoneidea.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:ACT\s*FIBERNET|ATRIA\s*CONVERGENCE)\b/i,
    canonicalName: "ACT Fibernet",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "helpdesk@actcorp.in",
    confidence: 97,
  },

  // ---- Video Streaming ----
  {
    pattern: /\bNETFLIX\b/i,
    canonicalName: "Netflix",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "info@account.netflix.com",
    confidence: 99,
  },
  {
    pattern: /\bHULU\b/i,
    canonicalName: "Hulu",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "support@hulu.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:DISNEY\s*PLUS|DISNEYPLUS|DISNEY\+)\b/i,
    canonicalName: "Disney+",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "help@disneyplus.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:HBO\s*MAX|MAX\.COM|WARNER\s*MAX)\b/i,
    canonicalName: "Max",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "support@max.com",
    confidence: 96,
  },
  {
    pattern: /\b(?:YOUTUBE\s*(?:PREMIUM|TV|RED)|GOOGLE\s*\*?\s*YOUTUBE)\b/i,
    canonicalName: "YouTube Premium",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "youtube-support@google.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:PARAMOUNT\s*PLUS|PARAMOUNT\+|PEACOCK\s*TV|CRUNCHYROLL|APPLE\s*TV\+|APPLE\.COM\/BILL\s*TV)\b/i,
    canonicalName: "Paramount+",
    category: "Video Streaming",
    isLikelySubscription: true,
    supportEmail: "support@paramountplus.com",
    confidence: 94,
  },

  // ---- Music Streaming ----
  {
    pattern: /\bSPOTIFY\b/i,
    canonicalName: "Spotify",
    category: "Music Streaming",
    isLikelySubscription: true,
    supportEmail: "support@spotify.com",
    confidence: 99,
  },
  {
    pattern: /\b(?:APPLE\s*MUSIC|APPLE\.COM\/BILL.*MUSIC|ITUNES.*MUSIC)\b/i,
    canonicalName: "Apple Music",
    category: "Music Streaming",
    isLikelySubscription: true,
    supportEmail: "billing@apple.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:TIDAL\s*MUSIC|TIDAL\.COM|SOUNDCLOUD\s*(?:GO|NEXT)|DEEZER)\b/i,
    canonicalName: "Tidal",
    category: "Music Streaming",
    isLikelySubscription: true,
    supportEmail: "support@tidal.com",
    confidence: 94,
  },

  // ---- Cloud Storage ----
  {
    pattern: /\b(?:ICLOUD|APPLE\.COM\/BILL.*(?:ICLOUD|STORAGE|CLOUD))\b/i,
    canonicalName: "iCloud+",
    category: "Cloud Storage",
    isLikelySubscription: true,
    supportEmail: "billing@apple.com",
    confidence: 97,
  },
  {
    pattern: /\bDROPBOX\b/i,
    canonicalName: "Dropbox",
    category: "Cloud Storage",
    isLikelySubscription: true,
    supportEmail: "support@dropbox.com",
    confidence: 99,
  },
  {
    pattern: /\b(?:GOOGLE\s*\*?\s*ONE|GOOGLE\s*\*?\s*STORAGE|GOOGLE\s*\*?\s*DRIVE|GOOGLE\s*\*?\s*SVCS)\b/i,
    canonicalName: "Google One",
    category: "Cloud Storage",
    isLikelySubscription: true,
    supportEmail: "googleone-support@google.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:BACKBLAZE|PCLOUD|ONEDRIVE|BOX\.COM)\b/i,
    canonicalName: "Backblaze",
    category: "Cloud Storage",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@backblaze.com",
    confidence: 94,
  },

  // ---- AI Tools ----
  {
    pattern: /\b(?:OPENAI|CHATGPT)\b/i,
    canonicalName: "ChatGPT Plus",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "support@openai.com",
    confidence: 99,
  },
  {
    pattern: /\b(?:ANTHROPIC|CLAUDE\.AI|CLAUDE\s*PRO)\b/i,
    canonicalName: "Claude Pro",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "support@anthropic.com",
    confidence: 99,
  },
  {
    pattern: /\bPERPLEXITY\b/i,
    canonicalName: "Perplexity Pro",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "support@perplexity.ai",
    confidence: 97,
  },
  {
    pattern: /\bMIDJOURNEY\b/i,
    canonicalName: "Midjourney",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "billing@midjourney.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:CURSOR\.SH|CURSOR\s*AI|ANYSHERE\s*CURSOR)\b/i,
    canonicalName: "Cursor Pro",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "hi@cursor.com",
    confidence: 96,
  },
  {
    pattern: /\b(?:ELEVENLABS|RUNWAY\s*ML|GEMINI\s*ADV)\b/i,
    canonicalName: "ElevenLabs",
    category: "AI Tools",
    isLikelySubscription: true,
    supportEmail: "support@elevenlabs.io",
    confidence: 95,
  },

  // ---- Design & Creative ----
  {
    pattern: /\b(?:ADOBE|CREATIVE\s*CLD|CREATIVE\s*CLOUD)\b/i,
    canonicalName: "Adobe Creative Cloud",
    category: "Design & Creative",
    isLikelySubscription: true,
    supportEmail: "billing@adobe.com",
    confidence: 99,
  },
  {
    pattern: /\bFIGMA\b/i,
    canonicalName: "Figma",
    category: "Design & Creative",
    isLikelySubscription: true,
    supportEmail: "support@figma.com",
    confidence: 98,
  },
  {
    pattern: /\bCANVA\b/i,
    canonicalName: "Canva Pro",
    category: "Design & Creative",
    isLikelySubscription: true,
    supportEmail: "support@canva.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:FRAMER|WEBFLOW|LOOM\.COM|DESCRIPT)\b/i,
    canonicalName: "Framer",
    category: "Design & Creative",
    isLikelySubscription: true,
    supportEmail: "support@framer.com",
    confidence: 94,
  },

  // ---- Productivity & SaaS ----
  {
    pattern: /\bNOTION\b/i,
    canonicalName: "Notion",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "team@makenotion.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:MICROSOFT\s*\*?\s*365|MSFT\s*\*?\s*365|OFFICE\s*365)\b/i,
    canonicalName: "Microsoft 365",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "billing@microsoft.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:GOOGLE\s*\*?\s*WORKSPACE|GOOGLE\s*GSUITE)\b/i,
    canonicalName: "Google Workspace",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "workspace-support@google.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:SLACK\s*TECH|SLACK\.COM)\b/i,
    canonicalName: "Slack",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "feedback@slack.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:ZOOM\.US|ZOOM\s*VIDEO)\b/i,
    canonicalName: "Zoom",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "billing@zoom.us",
    confidence: 97,
  },
  {
    pattern: /\b(?:LINKEDIN\s*PREM|LNKD\.IN|LINKEDIN\s*CORP)\b/i,
    canonicalName: "LinkedIn Premium",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "billing@linkedin.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:LINEAR\.APP|LINEAR\s*ORBIT)\b/i,
    canonicalName: "Linear",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "support@linear.app",
    confidence: 96,
  },
  {
    pattern: /\b(?:GRAMMARLY|AIRTABLE|ASANA|SUPERHUMAN|TODOIST|EVERNOTE|YNAB)\b/i,
    canonicalName: "Grammarly",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@grammarly.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:ATLASSIAN|JIRA|CONFLUENCE|TRELLO)\b/i,
    canonicalName: "Atlassian",
    category: "Productivity & SaaS",
    isLikelySubscription: true,
    supportEmail: "billing@atlassian.com",
    confidence: 96,
  },

  // ---- Developer Cloud ----
  {
    pattern: /\bGITHUB\b/i,
    canonicalName: "GitHub",
    category: "Developer Cloud",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@github.com",
    confidence: 98,
  },
  {
    pattern: /\bVERCEL\b/i,
    canonicalName: "Vercel",
    category: "Developer Cloud",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "billing@vercel.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:DIGITALOCEAN|HEROKU|RENDER\.COM|SUPABASE|CLOUDFLARE|GOOGLE\s*CLOUD|GCP\s*BILLING|FLY\.IO|RAILWAY\.APP)\b/i,
    canonicalName: "Cloud Hosting",
    category: "Developer Cloud",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "billing@cloudprovider.com",
    confidence: 95,
  },
  {
    pattern: /\b(?:NAMECHEAP|GODADDY|PORKBUN|SQUARESPACE\s*DOM)\b/i,
    canonicalName: "Namecheap Domains",
    category: "Developer Cloud",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@namecheap.com",
    confidence: 95,
  },

  // ---- Security & Privacy ----
  {
    pattern: /\b(?:1PASSWORD|AGILEBITS)\b/i,
    canonicalName: "1Password",
    category: "Security & Privacy",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@1password.com",
    confidence: 99,
  },
  {
    pattern: /\b(?:NORDVPN|EXPRESSVPN|PROTONVPN|PROTON\s*AG|MULLVAD|SURFSHARK)\b/i,
    canonicalName: "NordVPN",
    category: "Security & Privacy",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@nordvpn.com",
    confidence: 96,
  },
  {
    pattern: /\b(?:BITWARDEN|LASTPASS|DASHLANE)\b/i,
    canonicalName: "Bitwarden",
    category: "Security & Privacy",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@bitwarden.com",
    confidence: 95,
  },

  // ---- News & Media ----
  {
    pattern: /\b(?:NYT\s*DIGITAL|NYTIMES|NEW\s*YORK\s*TIMES)\b/i,
    canonicalName: "The New York Times",
    category: "News & Media",
    isLikelySubscription: true,
    supportEmail: "customercare@nytimes.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:WSJ|WALL\s*STREET\s*JOURNAL|DOW\s*JONES)\b/i,
    canonicalName: "The Wall Street Journal",
    category: "News & Media",
    isLikelySubscription: true,
    supportEmail: "support@wsj.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:SUBSTACK|MEDIUM\s*MEMBERSHIP|THE\s*ATLANTIC|ECONOMIST|BLOOMBERG|PATREON)\b/i,
    canonicalName: "Substack",
    category: "News & Media",
    isLikelySubscription: true,
    supportEmail: "support@substack.com",
    confidence: 95,
  },

  // ---- Fitness & Wellness ----
  {
    pattern: /\bHEADSPACE\b/i,
    canonicalName: "Headspace",
    category: "Fitness & Wellness",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "help@headspace.com",
    confidence: 97,
  },
  {
    pattern: /\bCALM\.COM|CALM\s*APP\b/i,
    canonicalName: "Calm",
    category: "Fitness & Wellness",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@calm.com",
    confidence: 96,
  },
  {
    pattern: /\b(?:PELOTON|STRAVA|WHOOP|OURA\s*RING|PLANET\s*FITNESS|EQUINOX|CLASSPASS|MYFITNESSPAL)\b/i,
    canonicalName: "Fitness Membership",
    category: "Fitness & Wellness",
    isLikelySubscription: true,
    supportEmail: "support@fitness.example",
    confidence: 95,
  },

  // ---- Education & Learning ----
  {
    pattern: /\bSKILLSHARE\b/i,
    canonicalName: "Skillshare",
    category: "Education & Learning",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "help@skillshare.com",
    confidence: 98,
  },
  {
    pattern: /\bDUOLINGO\b/i,
    canonicalName: "Duolingo Super",
    category: "Education & Learning",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "plus_support@duolingo.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:COURSERA|MASTERCLASS|BRILLIANT\.ORG|OREILLY\s*MEDIA)\b/i,
    canonicalName: "Coursera Plus",
    category: "Education & Learning",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "support@coursera.org",
    confidence: 95,
  },

  // ---- Shopping Memberships ----
  {
    pattern: /\b(?:COSTCO\s*(?:WHSE\s*)?MEMBERSHIP|COSTCO\s*ANNUAL)\b/i,
    canonicalName: "Costco Membership",
    category: "Shopping Membership",
    isLikelySubscription: true,
    isKnownAnnual: true,
    supportEmail: "service@costco.com",
    confidence: 97,
  },

  // ---- Utilities & Telecom ----
  {
    pattern: /\b(?:PG&E|PGE\s*ELECTRIC|PACIFIC\s*GAS)\b/i,
    canonicalName: "PG&E Electric",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "customerservice@pge.com",
    confidence: 98,
  },
  {
    pattern: /\b(?:CON\s*EDISON|CONED|DUKE\s*ENERGY|EDISON\s*ELECTRIC|WATER\s*UTILITY|CITY\s*WATER|MUNICIPAL\s*WATER)\b/i,
    canonicalName: "Electric & Water Utility",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    isVariableUtility: true,
    supportEmail: "billing@utility.example",
    confidence: 95,
  },
  {
    pattern: /\b(?:COMCAST|XFINITY)\b/i,
    canonicalName: "Xfinity Internet",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    supportEmail: "billing@xfinity.com",
    confidence: 97,
  },
  {
    pattern: /\b(?:VERIZON|AT&T|T-MOBILE|SPECTRUM\s*INTERNET|GOOGLE\s*FIBER)\b/i,
    canonicalName: "Telecom Service",
    category: "Utilities & Telecom",
    isLikelySubscription: true,
    supportEmail: "billing@telecom.example",
    confidence: 95,
  },

  // ---- Generic Apple Billing Fallback ----
  {
    pattern: /\b(?:APPLE\.COM\/BILL|APPLE\s*SERVICES|APPLE\s*ONE)\b/i,
    canonicalName: "Apple Services",
    category: "Cloud Storage",
    isLikelySubscription: true,
    supportEmail: "billing@apple.com",
    confidence: 88,
  },
];

function refineSpecificBrandName(raw: string, matched: MerchantRule): { name: string; email: string } {
  const upper = raw.toUpperCase();
  const specificMap: Array<[RegExp, string, string]> = [
    [/\bTRADER\s*JOE/i, "Trader Joe's", "support@traderjoes.com"],
    [/\bWHOLE\s*FOODS|WHOLEFDS/i, "Whole Foods Market", "support@wholefoods.com"],
    [/\bSAFEWAY/i, "Safeway", "support@safeway.com"],
    [/\bCHIPOTLE/i, "Chipotle", "support@chipotle.com"],
    [/\bSWEETGREEN/i, "Sweetgreen", "support@sweetgreen.com"],
    [/\bDOORDASH/i, "DoorDash", "support@doordash.com"],
    [/\bLYFT/i, "Lyft", "support@lyft.com"],
    [/\bBLUE\s*BOTTLE/i, "Blue Bottle Coffee", "support@bluebottlecoffee.com"],
    [/\bDUNKIN/i, "Dunkin'", "support@dunkindonuts.com"],
    [/\bPEACOCK/i, "Peacock", "support@peacocktv.com"],
    [/\bCRUNCHYROLL/i, "Crunchyroll", "support@crunchyroll.com"],
    [/\bSOUNDCLOUD/i, "SoundCloud Go+", "support@soundcloud.com"],
    [/\bDEEZER/i, "Deezer", "support@deezer.com"],
    [/\bWEBFLOW/i, "Webflow", "support@webflow.com"],
    [/\bLOOM\.COM/i, "Loom", "support@loom.com"],
    [/\bDESCRIPT/i, "Descript", "support@descript.com"],
    [/\bAIRTABLE/i, "Airtable", "support@airtable.com"],
    [/\bASANA/i, "Asana", "support@asana.com"],
    [/\bSUPERHUMAN/i, "Superhuman", "hello@superhuman.com"],
    [/\bYNAB/i, "YNAB", "help@ynab.com"],
    [/\bDIGITALOCEAN/i, "DigitalOcean", "billing@digitalocean.com"],
    [/\bSUPABASE/i, "Supabase", "billing@supabase.io"],
    [/\bRENDER\.COM/i, "Render", "billing@render.com"],
    [/\bCLOUDFLARE/i, "Cloudflare", "billing@cloudflare.com"],
    [/\bGODADDY/i, "GoDaddy", "support@godaddy.com"],
    [/\bEXPRESSVPN/i, "ExpressVPN", "support@expressvpn.com"],
    [/\bPROTON/i, "Proton", "support@proton.me"],
    [/\bMULLVAD/i, "Mullvad VPN", "support@mullvad.net"],
    [/\bLASTPASS/i, "LastPass", "support@lastpass.com"],
    [/\bDASHLANE/i, "Dashlane", "support@dashlane.com"],
    [/\bMEDIUM\s*MEMBERSHIP/i, "Medium", "yourfriends@medium.com"],
    [/\bPATREON/i, "Patreon", "support@patreon.com"],
    [/\bECONOMIST/i, "The Economist", "customercare@economist.com"],
    [/\bTHE\s*ATLANTIC/i, "The Atlantic", "support@theatlantic.com"],
    [/\bPELOTON/i, "Peloton", "support@onepeloton.com"],
    [/\bSTRAVA/i, "Strava", "support@strava.com"],
    [/\bWHOOP/i, "WHOOP", "support@whoop.com"],
    [/\bOURA/i, "Oura Membership", "support@ouraring.com"],
    [/\bPLANET\s*FITNESS/i, "Planet Fitness", "memberservices@planetfitness.com"],
    [/\bEQUINOX/i, "Equinox", "memberservices@equinox.com"],
    [/\bCLASSPASS/i, "ClassPass", "support@classpass.com"],
    [/\bMASTERCLASS/i, "MasterClass", "support@masterclass.com"],
    [/\bCON\s*EDISON|CONED/i, "Con Edison", "billing@coned.com"],
    [/\bVERIZON/i, "Verizon", "billing@verizon.com"],
    [/\bAT&T/i, "AT&T", "billing@att.com"],
    [/\bT-MOBILE/i, "T-Mobile", "billing@t-mobile.com"],
    [/\bGOOGLE\s*FIBER/i, "Google Fiber", "fiber-support@google.com"],
    [/\bAPPLE\s*ONE/i, "Apple One", "billing@apple.com"],
    [/\bAPPLE\.COM\/BILL\s*TV|APPLE\s*TV\+/i, "Apple TV+", "billing@apple.com"],
    [/\bGEMINI\s*ADV/i, "Google Gemini Advanced", "support@google.com"],
    [/\bRUNWAY\s*ML/i, "Runway ML", "support@runwayml.com"],
  ];

  for (const [rx, name, email] of specificMap) {
    if (rx.test(upper)) {
      return { name, email };
    }
  }

  return {
    name: matched.canonicalName,
    email:
      matched.supportEmail ??
      `support@${matched.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "")}.com`,
  };
}

function titleCaseClean(raw: string): string {
  const cleaned = raw
    .replace(/\[REDACTED-[A-Z]+\]/gi, "")
    .replace(/\b(?:POS|DEBIT|ACH|RECURRING|AUTOPAY|PURCHASE|CHECKCARD|SQ\s*\*|TST\s*\*|SP\s*\*|PAYPAL\s*\*)\b/gi, "")
    .replace(/\b(?:800|844|855|866|877|888)[- ]?\d{3}[- ]?\d{4}\b/g, "")
    .replace(/[*#][A-Z0-9]+/g, "")
    .replace(/\.(?:COM|IO|AI|CO|NET|ORG|APP|US)\b/gi, "")
    .replace(/\b(?:LLC|INC|CORP|LTD|USA|US|CA|NY|WA|TX)\b/gi, "")
    .replace(/[^A-Za-z0-9\s&+-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Unknown Merchant";

  const words = cleaned.split(" ").slice(0, 3);
  return words
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

export function classifyMerchantDeterministic(rawDescription: string): NormalizedMerchant {
  const upper = rawDescription.toUpperCase();
  const hasAnnualKeyword = /\b(?:ANNUAL|YEARLY|12[\s-]*MO|YR\s*PLAN|1YR)\b/i.test(upper);

  for (const rule of MERCHANT_RULES) {
    if (rule.pattern.test(upper)) {
      const refined = refineSpecificBrandName(rawDescription, rule);
      return {
        canonicalName: refined.name,
        category: rule.category,
        isLikelySubscription: rule.isLikelySubscription,
        isVariableUtility: Boolean(rule.isVariableUtility),
        isKnownAnnual: Boolean(rule.isKnownAnnual || hasAnnualKeyword),
        supportEmail: refined.email,
        confidence: rule.confidence ?? 95,
      };
    }
  }

  // Heuristic signals for unknown merchants
  const subHint =
    /\b(?:SUBSCR|SUBSCRIPTION|MEMBERSHIP|MONTHLY|ANNUAL|YEARLY|RECURRING|PREMIUM|PRO\s*PLAN|PLUS\s*PLAN|SAAS|BILLING|RENEWAL|CLOUD|HOSTING|STREAMING|VPN)\b/i.test(
      upper
    );
  const variableHint = /\b(?:ELECTRIC|UTILITY|WATER|GAS\s*CO|POWER\s*CO|HOSTING|USAGE|API\s*BILL)\b/i.test(
    upper
  );
  const nonSubHint =
    /\b(?:STORE\s*#|CAFE|COFFEE|RESTAURANT|PIZZA|BURGER|SUSHI|BAKERY|MARKET|MART|GROCERY|PHARMACY|CVS|WALGREENS|AIRLINE|HOTEL|AIRBNB|PARKING|TAXI|GAS\s*STATION)\b/i.test(
      upper
    );

  const canonical = titleCaseClean(rawDescription);
  const slug = canonical.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant";

  let category = "Other";
  if (variableHint) category = "Utilities & Telecom";
  else if (/\b(?:AI|GPT|LLM)\b/i.test(upper)) category = "AI Tools";
  else if (/\b(?:VPN|PASSWORD|SECURITY|ANTIVIRUS)\b/i.test(upper)) category = "Security & Privacy";
  else if (/\b(?:CLOUD|STORAGE|BACKUP|DRIVE)\b/i.test(upper)) category = "Cloud Storage";
  else if (/\b(?:MUSIC|AUDIO|RADIO)\b/i.test(upper)) category = "Music Streaming";
  else if (/\b(?:TV|STREAM|VIDEO|CINEMA)\b/i.test(upper)) category = "Video Streaming";
  else if (/\b(?:GYM|FITNESS|YOGA|WELLNESS)\b/i.test(upper)) category = "Fitness & Wellness";
  else if (/\b(?:NEWS|TIMES|JOURNAL|MAGAZINE)\b/i.test(upper)) category = "News & Media";
  else if (subHint) category = "Productivity & SaaS";

  return {
    canonicalName: canonical,
    category,
    isLikelySubscription: nonSubHint ? false : subHint || variableHint,
    isVariableUtility: variableHint,
    isKnownAnnual: hasAnnualKeyword,
    supportEmail: `support@${slug}.com`,
    confidence: subHint ? 76 : 62,
  };
}

const llmItemSchema = z.object({
  key: z.string(),
  canonical_name: z.string().min(1).max(80),
  category: z.string().min(1),
  is_likely_subscription: z.boolean(),
  is_variable_utility: z.boolean().optional().default(false),
  is_known_annual: z.boolean().optional().default(false),
  support_email: z.string().optional().default(""),
});

const llmBatchResponseSchema = z.object({
  results: z.array(llmItemSchema),
});

export function detectConfiguredLlmProvider():
  | { provider: "openai"; apiKey: string; model: string }
  | { provider: "gemini"; apiKey: string; model: string }
  | { provider: "groq"; apiKey: string; model: string }
  | null {
  if (process.env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    };
  }
  if (process.env.GEMINI_API_KEY) {
    return {
      provider: "gemini",
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      provider: "groq",
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    };
  }
  return null;
}

async function callJsonLlm(
  systemPrompt: string,
  userPrompt: string,
  geminiResponseSchema?: Record<string, unknown>
): Promise<string | null> {
  const cfg = detectConfiguredLlmProvider();
  if (!cfg) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    if (cfg.provider === "openai" || cfg.provider === "groq") {
      const url =
        cfg.provider === "openai"
          ? "https://api.openai.com/v1/chat/completions"
          : "https://api.groq.com/openai/v1/chat/completions";

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content ?? null;
    }

    if (cfg.provider === "gemini") {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
            ...(geminiResponseSchema ? { responseSchema: geminiResponseSchema } : {}),
          },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return json.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Deduplicates merchant strings and runs structured-JSON normalization.
 * Uses configured LLM (OpenAI / Gemini / Groq) with retry + deterministic fallback,
 * ensuring low latency and zero failures on large statements.
 */
export async function normalizeMerchantBatch(sanitizedDescriptions: string[]): Promise<{
  byDescription: Map<string, NormalizedMerchant>;
  uniqueMerchantCount: number;
  engineMode: string;
}> {
  const keyToSample = new Map<string, string>();
  const descToKey = new Map<string, string>();

  for (const desc of sanitizedDescriptions) {
    const key = buildMerchantDedupKey(desc) || desc.toUpperCase();
    descToKey.set(desc, key);
    if (!keyToSample.has(key)) {
      keyToSample.set(key, desc);
    }
  }

  const uniqueKeys = Array.from(keyToSample.keys());
  const resolvedByKey = new Map<string, NormalizedMerchant>();
  const ambiguousForLlm: Array<{ key: string; sample: string }> = [];

  for (const key of uniqueKeys) {
    const sample = keyToSample.get(key) ?? key;
    const det = classifyMerchantDeterministic(sample);
    resolvedByKey.set(key, det);
    if (det.confidence < 85) {
      ambiguousForLlm.push({ key, sample });
    }
  }

  const llmConfig = detectConfiguredLlmProvider();
  let engineMode = "deterministic-agent";

  if (llmConfig && ambiguousForLlm.length > 0) {
    const validCategories = new Set<string>(SUBSCRIPTION_CATEGORIES);
    const chunkSize = 50;
    let llmSucceededAny = false;

    for (let i = 0; i < ambiguousForLlm.length; i += chunkSize) {
      const chunk = ambiguousForLlm.slice(i, i + chunkSize);
      const systemPrompt = `You are SubRadar's Merchant Normalization Agent. Given PII-sanitized bank statement descriptors, return strict JSON: {"results":[{"key":"...","canonical_name":"...","category":"...","is_likely_subscription":boolean,"is_variable_utility":boolean,"is_known_annual":boolean,"support_email":"..."}]}. Allowed categories: ${SUBSCRIPTION_CATEGORIES.join(", ")}. Coffee shops, groceries, rideshare, restaurants, and one-off retail marketplaces MUST have is_likely_subscription: false. Utilities and metered cloud hosting (AWS/Vercel/electric/water) MUST have is_variable_utility: true.`;
      const userPrompt = JSON.stringify({
        merchants: chunk.map((c) => ({ key: c.key, raw_description: c.sample })),
      });

      const merchantBatchSchema: Record<string, unknown> = {
        type: "OBJECT",
        properties: {
          results: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                key: { type: "STRING" },
                canonical_name: { type: "STRING" },
                category: { type: "STRING", enum: [...SUBSCRIPTION_CATEGORIES] },
                is_likely_subscription: { type: "BOOLEAN" },
                is_variable_utility: { type: "BOOLEAN" },
                is_known_annual: { type: "BOOLEAN" },
                support_email: { type: "STRING" },
              },
              required: ["key", "canonical_name", "category", "is_likely_subscription"],
            },
          },
        },
        required: ["results"],
      };

      for (let attempt = 0; attempt < 2; attempt++) {
        const raw = await callJsonLlm(systemPrompt, userPrompt, merchantBatchSchema);
        if (!raw) continue;
        try {
          const parsed = llmBatchResponseSchema.parse(JSON.parse(raw));
          for (const item of parsed.results) {
            const safeCat = validCategories.has(item.category) ? item.category : "Other";
            const fallbackEmail = `support@${item.canonical_name.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant"}.com`;
            resolvedByKey.set(item.key, {
              canonicalName: item.canonical_name.trim(),
              category: safeCat,
              isLikelySubscription: item.is_likely_subscription,
              isVariableUtility: item.is_variable_utility,
              isKnownAnnual: item.is_known_annual,
              supportEmail:
                item.support_email && item.support_email.includes("@")
                  ? item.support_email.trim()
                  : fallbackEmail,
              confidence: 92,
            });
          }
          llmSucceededAny = true;
          break;
        } catch {
          // Retry once on malformed JSON, then keep deterministic fallback
        }
      }
    }

    if (llmSucceededAny) {
      engineMode = `${llmConfig.provider}:${llmConfig.model}`;
    }
  } else if (llmConfig) {
    engineMode = `hybrid:${llmConfig.provider}`;
  }

  const byDescription = new Map<string, NormalizedMerchant>();
  for (const desc of sanitizedDescriptions) {
    const key = descToKey.get(desc) ?? desc.toUpperCase();
    const resolved = resolvedByKey.get(key) ?? classifyMerchantDeterministic(desc);
    byDescription.set(desc, resolved);
  }

  return {
    byDescription,
    uniqueMerchantCount: uniqueKeys.length,
    engineMode,
  };
}

export interface DraftEmailParams {
  merchantName: string;
  category: string;
  actionType: "cancel" | "refund" | "downgrade";
  tone: "polite" | "firm" | "concise";
  currentAmount: number;
  previousAmount: number | null;
  billingCycle: string;
  lastChargeDate: string;
  recipientEmail: string;
  userName: string;
  userEmail: string;
  anomalySummary?: string;
}

const llmDraftSchema = z.object({
  subject: z.string().min(4).max(180),
  body: z.string().min(20).max(3000),
});

export async function draftActionEmail(params: DraftEmailParams): Promise<{
  recipientEmail: string;
  subject: string;
  body: string;
  engineMode: string;
}> {
  const amt = formatCurrency(params.currentAmount);
  const prevAmt = params.previousAmount ? formatCurrency(params.previousAmount) : null;
  const chargeDateFormatted = formatDateShort(params.lastChargeDate);
  const hasHike =
    params.previousAmount !== null && params.currentAmount > params.previousAmount * 1.02;

  const llmCfg = detectConfiguredLlmProvider();
  if (llmCfg) {
    const systemPrompt = `You are SubRadar's Action Drafting Agent. Draft a ready-to-send customer support email in strict JSON format: {"subject":"...","body":"..."}. Keep it clear, specific, courteous, and free of placeholder fluff. Tone: ${params.tone}.`;
    const userPrompt = JSON.stringify({
      action: params.actionType,
      merchant: params.merchantName,
      category: params.category,
      billing_cycle: params.billingCycle,
      last_charge_date: params.lastChargeDate,
      last_charge_amount: amt,
      previous_charge_amount: prevAmt,
      anomaly_note: params.anomalySummary ?? null,
      sender_name: params.userName,
      sender_email: params.userEmail,
    });

    const draftResponseSchema: Record<string, unknown> = {
      type: "OBJECT",
      properties: {
        subject: { type: "STRING" },
        body: { type: "STRING" },
      },
      required: ["subject", "body"],
    };

    const raw = await callJsonLlm(systemPrompt, userPrompt, draftResponseSchema);
    if (raw) {
      try {
        const parsed = llmDraftSchema.parse(JSON.parse(raw));
        return {
          recipientEmail: params.recipientEmail,
          subject: parsed.subject.trim(),
          body: parsed.body.trim(),
          engineMode: `${llmCfg.provider}:${llmCfg.model}`,
        };
      } catch {
        // Fall through to deterministic agent template
      }
    }
  }

  // Deterministic contextual drafting engine
  const greeting =
    params.tone === "concise"
      ? `Hello ${params.merchantName} Team,`
      : `Hello ${params.merchantName} Billing & Support Team,`;

  const signOff =
    params.tone === "firm"
      ? `Please confirm in writing once this request has been processed.\n\nSincerely,\n${params.userName}\n${params.userEmail}`
      : params.tone === "concise"
        ? `Please reply with confirmation.\n\nThanks,\n${params.userName}\n${params.userEmail}`
        : `Thank you for your help, and please let me know if you need any additional information to verify my account.\n\nBest regards,\n${params.userName}\n${params.userEmail}`;

  let subject = "";
  let body = "";

  if (params.actionType === "cancel") {
    subject =
      params.tone === "firm"
        ? `Immediate Cancellation Request — ${params.merchantName} (${amt} ${params.billingCycle})`
        : `Subscription Cancellation Request — ${params.merchantName}`;

    const reasonLine =
      hasHike && prevAmt
        ? `I noticed my most recent charge increased from ${prevAmt} to ${amt}, and I have decided to discontinue my plan.`
        : params.anomalySummary
          ? `As part of consolidating my ${params.category.toLowerCase()} subscriptions (${params.anomalySummary}), I no longer need this plan.`
          : `I am currently reviewing my recurring subscriptions and no longer require this service.`;

    if (params.tone === "concise") {
      body = `${greeting}\n\nPlease cancel my ${params.billingCycle} ${params.merchantName} subscription associated with ${params.userEmail} effective immediately and revoke any active UPI AutoPay / RBI card e-mandate.\n\nMost recent charge: ${amt} on ${chargeDateFormatted}.\n\n${signOff}`;
    } else if (params.tone === "firm") {
      body = `${greeting}\n\nI am writing to formally request the cancellation of my ${params.billingCycle} ${params.merchantName} subscription and the immediate revocation of any recurring UPI AutoPay or RBI e-mandate / standing instruction on my account (${params.userEmail}).\n\n• Merchant: ${params.merchantName}\n• Most Recent Charge: ${amt} on ${chargeDateFormatted}\n• Billing Cycle: ${params.billingCycle}\n\n${reasonLine} Please confirm the effective cancellation date and that no further auto-debits will be initiated.\n\n${signOff}`;
    } else {
      body = `${greeting}\n\nI hope you're having a great day. I would like to cancel my ${params.billingCycle} ${params.merchantName} subscription linked to ${params.userEmail} prior to the next billing cycle and disable any active UPI AutoPay / card e-mandate.\n\nFor reference, my most recent charge was ${amt} on ${chargeDateFormatted}. ${reasonLine}\n\nCould you please confirm once auto-renewal has been turned off and share the date my access will end?\n\n${signOff}`;
    }
  } else if (params.actionType === "refund") {
    subject =
      hasHike && prevAmt
        ? `Refund Request for Unannounced Price Increase (${amt} on ${chargeDateFormatted}) — ${params.merchantName}`
        : `Refund & Cancellation Request (${amt} on ${chargeDateFormatted}) — ${params.merchantName}`;

    const hikeContext =
      hasHike && prevAmt
        ? `My billing rate jumped from ${prevAmt} to ${amt} on ${chargeDateFormatted} without my active renewal confirmation.`
        : `My ${params.billingCycle} subscription renewed for ${amt} on ${chargeDateFormatted}, and I intended to cancel prior to the renewal date.`;

    if (params.tone === "concise") {
      body = `${greeting}\n\nI am requesting a refund of ${amt} charged on ${chargeDateFormatted} for my ${params.merchantName} account (${params.userEmail}), along with cancellation of future auto-renewals and revocation of any active UPI AutoPay / RBI e-mandate. ${hikeContext}\n\n${signOff}`;
    } else if (params.tone === "firm") {
      body = `${greeting}\n\nI am writing to request a full refund of the ${amt} charge posted on ${chargeDateFormatted} to my account (${params.userEmail}), and the immediate cancellation of my ${params.billingCycle} ${params.merchantName} plan along with revocation of any UPI AutoPay / RBI e-mandate.\n\n${hikeContext} I have not utilized the service for this new billing period and request that the ${amt} charge be reversed to my original payment method within 5–7 business days.\n\n${signOff}`;
    } else {
      body = `${greeting}\n\nI'm reaching out regarding a recent ${amt} charge from ${params.merchantName} on ${chargeDateFormatted} on my account (${params.userEmail}).\n\n${hikeContext} Would you be able to issue a courtesy refund for this ${amt} renewal and cancel future recurring billing / auto-debit mandates on my account?\n\n${signOff}`;
    }
  } else {
    // downgrade / price-hike retention
    subject =
      hasHike && prevAmt
        ? `Inquiry Regarding Recent Price Change (${prevAmt} → ${amt}) — ${params.merchantName}`
        : `Plan Downgrade / Lower-Tier Options — ${params.merchantName}`;

    const detail =
      hasHike && prevAmt
        ? `I've enjoyed using ${params.merchantName}, but I noticed my latest ${params.billingCycle} bill on ${chargeDateFormatted} increased from ${prevAmt} to ${amt}. Before cancelling, I wanted to ask whether I can stay on my previous ${prevAmt} rate or downgrade to a lower-cost tier.`
        : `I currently pay ${amt} (${params.billingCycle}, last billed ${chargeDateFormatted}) for ${params.merchantName} on ${params.userEmail}. Before cancelling to reduce my recurring costs, could you let me know if there is a lower-cost plan, student/loyalty discount, or pause option available?`;

    body = `${greeting}\n\n${detail}\n\nIf a lower-cost tier is not available, please let me know so I can cancel before my next renewal date.\n\n${signOff}`;
  }

  return {
    recipientEmail: params.recipientEmail,
    subject,
    body,
    engineMode: "deterministic-agent",
  };
}
