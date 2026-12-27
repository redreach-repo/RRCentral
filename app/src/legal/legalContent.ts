// Public legal pages for HighMast (privacy, terms, data deletion).
// One source for both the static HTML files written at build time (so
// GitHub Pages answers 200 with the full text, readable by crawlers such as
// Meta's App Review checker that run no JavaScript) and the in-app React
// route used in dev and client-side navigation.
//
// Pure module: no import.meta, no DOM, so vite.config.ts can import it.

export const LEGAL_COMPANY = {
  name: 'Red Reach Middle East FZE',
  address: 'P.O. Box 7073, Umm Al Quwain, United Arab Emirates',
  email: 'info@redreach.ae',
  product: 'HighMast',
  site: 'https://highmast.redreach.ae',
} as const

/** Shown as "Last updated" on every legal page. */
export const LEGAL_UPDATED = '27 December 2026'

/** Inline text: plain strings, or a link. */
export type LegalInline = string | { text: string; href: string }

export type LegalBlock =
  | { kind: 'p'; content: LegalInline[] }
  | { kind: 'ul'; items: LegalInline[][] }
  | { kind: 'ol'; items: LegalInline[][] }

export type LegalSection = { heading: string; blocks: LegalBlock[] }

export type LegalPage = {
  /** Address without slashes, e.g. 'privacy'. Served at /privacy and /privacy/. */
  path: string
  /** Short label for links. */
  label: string
  title: string
  description: string
  intro: LegalInline[][]
  sections: LegalSection[]
}

const mail = (subject?: string): LegalInline => ({
  text: LEGAL_COMPANY.email,
  href: `mailto:${LEGAL_COMPANY.email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`,
})
const link = (text: string, path: string): LegalInline => ({ text, href: `/${path}` })

const p = (...content: LegalInline[]): LegalBlock => ({ kind: 'p', content })
const ul = (...items: (LegalInline | LegalInline[])[]): LegalBlock => ({
  kind: 'ul',
  items: items.map((i) => (Array.isArray(i) ? i : [i])),
})
const ol = (...items: (LegalInline | LegalInline[])[]): LegalBlock => ({
  kind: 'ol',
  items: items.map((i) => (Array.isArray(i) ? i : [i])),
})

const C = LEGAL_COMPANY

const contactSection = (subject: string): LegalSection => ({
  heading: 'Contact us',
  blocks: [
    p(`${C.name}`),
    p(C.address),
    p('Email: ', mail(subject)),
  ],
})

export const PRIVACY_PAGE: LegalPage = {
  path: 'privacy',
  label: 'Privacy Policy',
  title: `Privacy Policy | ${C.product}`,
  description: `How ${C.name} collects, uses, keeps and protects personal data in ${C.product}, including WhatsApp Business messaging.`,
  intro: [
    [
      `This Privacy Policy explains how ${C.name} ("Red Reach", "we", "us") handles personal data when you use ${C.product}, our CRM, quoting, delivery and finance platform at `,
      { text: 'highmast.redreach.ae', href: C.site },
      ', and when you message a business that uses HighMast through WhatsApp.',
    ],
    [
      'We follow the UAE Federal Decree-Law No. 45 of 2021 on the Protection of Personal Data (PDPL) and, where it applies to you, the EU and UK General Data Protection Regulation (GDPR).',
    ],
  ],
  sections: [
    {
      heading: '1. Who is responsible for your data',
      blocks: [
        p(`${C.name}, ${C.address}, is the controller of the account data of people who sign in to HighMast and of data we use to run and improve the service.`),
        p(
          'Businesses that use HighMast (our "customers") decide what data about their own clients, contacts, employees and WhatsApp contacts they put into their workspace. For that data the business is the controller and Red Reach processes it on their behalf, under their instructions. If you are a contact of such a business, you can also ask that business directly about your data.',
        ),
      ],
    },
    {
      heading: '2. Data we collect',
      blocks: [
        p('Account and workspace data:'),
        ul(
          'name, work email address, phone number, job title, department and role',
          'sign-in data such as password hashes, two-step verification settings, session and device information, IP address and the time of each sign-in',
          'workspace settings, branding and preferences',
        ),
        p('CRM and business data our customers store in HighMast:'),
        ul(
          'client and contact records (names, company, email, phone, address, tax registration number)',
          'quotations, purchase orders, delivery notes, invoices, payments, contracts and signed documents',
          'notes, tasks, follow-ups, files and attachments',
          'HR records where a customer uses the HR features (for example employee details, leave, attendance and payroll)',
        ),
        p('WhatsApp Business messaging data:'),
        ul(
          'the WhatsApp phone number and profile name of people who message a business, or who a business messages, through HighMast',
          'message content, including text, images, documents, voice notes and other media',
          'message times, delivery and read status, and message template details',
          'the business phone number and WhatsApp Business Account identifiers that a customer connects',
        ),
        p('Usage and technical data:'),
        ul(
          'logs of actions in the app (an audit log), error reports and basic performance data',
          'browser type, device type and approximate location derived from IP address',
        ),
        p('We do not ask for, and ask our customers not to store, special category data (such as health or religious data) unless the law allows it and it is needed.'),
      ],
    },
    {
      heading: '3. How we use data',
      blocks: [
        ul(
          'to provide HighMast: sign-in, storing and showing records, creating documents, sending and receiving messages and email',
          'to send and receive WhatsApp messages on behalf of the business you are talking to, and to show that conversation to the authorised staff of that business',
          'to keep the service secure, prevent fraud and misuse, and keep an audit trail',
          'to give support and answer requests',
          'to bill customers for the service',
          'to meet legal, tax and accounting duties',
          'to improve the service using aggregated or de-identified usage data',
        ),
        p('We do not sell personal data. We do not use WhatsApp message content for advertising, and we do not use it to build profiles of people for any purpose other than the conversation with the business.'),
      ],
    },
    {
      heading: '4. Legal bases',
      blocks: [
        p('We rely on:'),
        ul(
          'performance of a contract, to provide HighMast to our customers and their users',
          'legitimate interests, to keep the service secure and to improve it, balanced against your rights',
          'legal obligation, for tax, accounting and other records the law requires',
          'consent, where it is required, for example for optional features; you can withdraw consent at any time',
        ),
        p('For data a business stores in its workspace, the business is responsible for having a legal basis, such as your consent to be contacted on WhatsApp.'),
      ],
    },
    {
      heading: '5. WhatsApp Business messaging',
      blocks: [
        p(
          'HighMast connects to the WhatsApp Business Platform (Cloud API) provided by Meta Platforms, Inc. and its affiliates. When you message a business that uses HighMast, your message is delivered by WhatsApp to Meta\'s servers and then to HighMast, where it is stored in that business\'s workspace. Replies from the business travel the same way in reverse.',
        ),
        ul(
          'WhatsApp messages are end-to-end encrypted between you and the WhatsApp Business Platform. Once delivered to HighMast they are encrypted in transit and at rest, and only authorised users of that business can see them.',
          [
            'Meta processes this data under its own terms and policies, including the ',
            { text: 'WhatsApp Business Privacy Policy', href: 'https://www.whatsapp.com/legal/business-policy/' },
            '.',
          ],
          'A business only messages you first with an approved template, and should only do so where you have agreed to hear from it. You can stop messages at any time by replying STOP, by blocking the number in WhatsApp, or by telling the business.',
          'Access tokens and secrets for connected WhatsApp numbers are stored encrypted and are never shown in the app after they are saved.',
        ),
      ],
    },
    {
      heading: '6. Who we share data with',
      blocks: [
        p('We share data only as needed to run HighMast, with service providers bound by contract to protect it:'),
        ul(
          'cloud hosting and database (Supabase, GitHub Pages and Vercel)',
          'messaging: Meta (WhatsApp Business Platform), Telegram where a customer connects it, and email providers such as Zoho Mail',
          'file storage where a customer connects it (Google Drive)',
          'payments (Stripe)',
          'AI features that a customer turns on (for example Anthropic), used only to produce the result the user asked for',
          'error monitoring and meeting notes tools where a customer turns them on',
        ),
        p('We may also share data when the law requires it, to protect rights and safety, or as part of a merger or sale of the business, in which case this policy continues to apply.'),
      ],
    },
    {
      heading: '7. International transfers',
      blocks: [
        p(
          'Some of our providers store or process data outside the UAE, for example in the European Union or the United States. Where we transfer personal data abroad we do so as the PDPL and GDPR allow, for example to countries with adequate protection or under standard contractual clauses or equivalent safeguards.',
        ),
      ],
    },
    {
      heading: '8. How long we keep data',
      blocks: [
        ul(
          'Account data: for as long as the account is active, then deleted or anonymised within 90 days after the account or workspace is closed.',
          'CRM and business data: for as long as the customer keeps it in its workspace, or until the customer or you ask us to delete it.',
          [
            'WhatsApp messages: for as long as the business keeps the conversation, or until deletion is requested. See our ',
            link('Data Deletion Instructions', 'data-deletion'),
            '.',
          ],
          'Invoices, payments and other financial records: for the period UAE tax and commercial law requires (generally at least 5 years, and up to 7 years for corporate tax records).',
          'Security and audit logs: up to 2 years, unless needed longer to investigate an incident.',
          'Backups: overwritten on a rolling cycle, normally within 30 days.',
        ),
      ],
    },
    {
      heading: '9. How we protect data',
      blocks: [
        ul(
          'encryption in transit (HTTPS/TLS) and at rest',
          'row-level security so each workspace and role sees only its own data',
          'two-step verification for staff accounts and role-based access',
          'an append-only audit log of sensitive actions',
          'encrypted storage of access tokens and other secrets',
        ),
        p('No system is completely secure. If a breach affects your personal data we will tell you and the relevant authorities as the law requires.'),
      ],
    },
    {
      heading: '10. Your rights',
      blocks: [
        p('Under the PDPL and, where it applies, the GDPR, you have the right to:'),
        ul(
          'know what personal data we hold about you and get a copy of it',
          'correct data that is wrong or incomplete',
          'have your data deleted',
          'restrict or object to some processing, including direct marketing',
          'receive your data in a portable format',
          'withdraw consent at any time, where processing is based on consent',
          'complain to a data protection authority, such as the UAE Data Office, or your local authority in the EU or UK',
        ),
        p(
          'To use any of these rights, email ',
          mail('Privacy request'),
          '. We may ask you to confirm your identity. We answer within 30 days. If your data is held in a business\'s workspace, we may pass your request to that business, which is responsible for answering it.',
        ),
      ],
    },
    {
      heading: '11. Cookies and local storage',
      blocks: [
        p(
          'HighMast uses only the cookies and browser storage needed to keep you signed in, remember your settings (such as light or dark mode) and let the app work offline. We do not use advertising or cross-site tracking cookies.',
        ),
      ],
    },
    {
      heading: '12. Children',
      blocks: [p('HighMast is a business tool and is not meant for anyone under 18. We do not knowingly collect data from children.')],
    },
    {
      heading: '13. Changes to this policy',
      blocks: [
        p('We may update this policy. We will post the new version on this page with a new "Last updated" date, and tell customers about important changes.'),
      ],
    },
    contactSection('Privacy question'),
  ],
}

export const TERMS_PAGE: LegalPage = {
  path: 'terms',
  label: 'Terms of Service',
  title: `Terms of Service | ${C.product}`,
  description: `The terms for using ${C.product}, the CRM, quoting, delivery and finance platform by ${C.name}.`,
  intro: [
    [
      `These Terms of Service ("Terms") are an agreement between you and ${C.name} ("Red Reach", "we", "us"), ${C.address}, for the use of ${C.product} at `,
      { text: 'highmast.redreach.ae', href: C.site },
      ' and its related apps and services (the "Service").',
    ],
    [
      'By signing in or using the Service you agree to these Terms. If you use the Service for a company, you confirm you may accept these Terms for it, and "you" includes that company. If a signed order form or agreement with us says something different, that agreement wins.',
    ],
  ],
  sections: [
    {
      heading: '1. The Service',
      blocks: [
        p(
          'HighMast lets businesses manage clients, sales, quotations, purchase orders, delivery notes, invoices, payments, contracts, HR records and customer messaging, including WhatsApp Business messaging. Features may change over time. We may add, change or remove features, and will tell you in advance where a change materially reduces what you pay for.',
        ),
      ],
    },
    {
      heading: '2. Accounts',
      blocks: [
        ul(
          'You must give accurate information and keep it up to date.',
          'Keep your password and two-step verification safe. You are responsible for what happens under your account.',
          'Workspace admins decide who has access and what each user can see.',
          'Tell us straight away at info@redreach.ae if you think your account has been misused.',
        ),
      ],
    },
    {
      heading: '3. Acceptable use',
      blocks: [
        p('You must not:'),
        ul(
          'break any law, or anyone else\'s rights, when using the Service',
          'send spam or unsolicited messages, or message people on WhatsApp who have not agreed to hear from you',
          'upload malware, or try to break, overload or get around the security of the Service',
          'access another workspace\'s data, or try to',
          'resell or copy the Service, or reverse engineer it, except where the law allows',
          'store data you have no right to store, or special category data without a legal basis',
        ),
      ],
    },
    {
      heading: '4. WhatsApp and other third party services',
      blocks: [
        p(
          'If you connect WhatsApp, you must also follow the WhatsApp Business Terms of Service, the WhatsApp Business Messaging Policy and the WhatsApp Commerce Policy, as Meta updates them. You are responsible for getting the consent of the people you message and for the content you send. Meta may limit or suspend your WhatsApp number under its own rules, and we are not responsible for that.',
        ),
        p(
          'Other connected services (such as Google Drive, Zoho Mail, Stripe, Telegram or AI providers) are provided by third parties under their own terms. We are not responsible for them, but we will use them only as described in our ',
          link('Privacy Policy', 'privacy'),
          '.',
        ),
      ],
    },
    {
      heading: '5. Your data',
      blocks: [
        p(
          'You own the data you put into the Service. You give us the right to host, copy, process and show it only to provide and support the Service for you. We handle personal data as described in our ',
          link('Privacy Policy', 'privacy'),
          ', and, where we process it for you, as your processor.',
        ),
        p(
          'You can export your data while your account is active. When your workspace is closed we delete your data as described in the Privacy Policy and our ',
          link('Data Deletion Instructions', 'data-deletion'),
          ', except records the law requires us to keep.',
        ),
      ],
    },
    {
      heading: '6. Fees and payment',
      blocks: [
        p(
          'Paid plans are charged at the prices agreed in your order or shown when you subscribe. Unless agreed otherwise, fees are billed in advance, are not refundable, and exclude VAT, which is added where it applies. If payment is late we may suspend the Service after giving you notice.',
        ),
      ],
    },
    {
      heading: '7. Our intellectual property',
      blocks: [
        p(
          'The Service, the HighMast name and logo, and all software and content we provide belong to Red Reach or its licensors. These Terms give you a limited, non-exclusive, non-transferable right to use the Service while your account is active. If you send us feedback, we may use it freely.',
        ),
      ],
    },
    {
      heading: '8. Availability and support',
      blocks: [
        p(
          'We work to keep the Service available and secure, but it may sometimes be unavailable for maintenance, updates or reasons outside our control. Support is available at info@redreach.ae.',
        ),
      ],
    },
    {
      heading: '9. Disclaimers',
      blocks: [
        p(
          'Except as stated in these Terms, the Service is provided "as is" and "as available". To the extent the law allows, we give no other warranties, such as fitness for a particular purpose. Documents, calculations, tax figures and AI suggestions in the Service are tools to help you; you are responsible for checking them before you rely on or send them.',
        ),
      ],
    },
    {
      heading: '10. Limitation of liability',
      blocks: [
        p(
          'To the extent the law allows, neither party is liable for indirect or consequential loss, or loss of profit, revenue, data or goodwill. Our total liability under these Terms in any 12 months is limited to the fees you paid us for the Service in those 12 months. Nothing in these Terms limits liability that cannot be limited by law, such as for fraud.',
        ),
      ],
    },
    {
      heading: '11. Suspension and ending',
      blocks: [
        p(
          'You may stop using the Service at any time. We may suspend or end your access if you seriously or repeatedly break these Terms, if you do not pay, or if the law requires it, and we will give notice where we reasonably can. Sections that by their nature should survive (such as data, fees owed, liability and governing law) continue after the Terms end.',
        ),
      ],
    },
    {
      heading: '12. Changes to these Terms',
      blocks: [
        p(
          'We may update these Terms. We will post the new version on this page with a new "Last updated" date and tell customers about important changes at least 30 days before they apply. If you keep using the Service after that, you accept the new Terms.',
        ),
      ],
    },
    {
      heading: '13. Governing law',
      blocks: [
        p(
          'These Terms are governed by the laws of the United Arab Emirates as applied in the Emirate of Umm Al Quwain. The courts of Umm Al Quwain have exclusive jurisdiction over any dispute, unless the parties agree another forum in writing.',
        ),
      ],
    },
    contactSection('Terms of Service question'),
  ],
}

export const DATA_DELETION_PAGE: LegalPage = {
  path: 'data-deletion',
  label: 'Data Deletion',
  title: `User Data Deletion Instructions | ${C.product}`,
  description: `How users of ${C.product} and WhatsApp contacts can ask ${C.name} to delete their data. Requests are completed within 30 days.`,
  intro: [
    [
      `You can ask ${C.name} to delete the personal data that ${C.product} holds about you at any time. This applies to HighMast users and to anyone who has messaged, or been messaged by, a business that uses HighMast on WhatsApp.`,
    ],
  ],
  sections: [
    {
      heading: 'How to request deletion',
      blocks: [
        ol(
          ['Email ', mail('Data deletion request'), ' with the subject "Data deletion request".'],
          'Tell us who you are: your name and the email address you use to sign in to HighMast, or, for WhatsApp, the phone number (with country code) you messaged from.',
          'If you know it, tell us the name of the business you were in contact with, and say whether you want all of your data deleted or only some of it.',
        ),
        p(
          'We will confirm we have your request within 3 working days. We may ask you to confirm your identity, for example by replying from the same email address or sending a message from the same WhatsApp number, so that nobody can delete your data without your permission.',
        ),
      ],
    },
    {
      heading: 'What happens next',
      blocks: [
        ul(
          'We delete your data, or make it anonymous, within 30 days of receiving your verified request, and email you to confirm when it is done.',
          'For WhatsApp contacts this covers your phone number, profile name, messages, media and delivery records in HighMast.',
          'For HighMast users this covers your account, profile, sign-in history and the personal data linked to you.',
          'Copies in our backups are overwritten on a rolling cycle, normally within a further 30 days.',
          'If your data is held in a business\'s workspace, we tell that business about the deletion. We may ask the business to confirm first where it needs the record for a legal reason, and we will tell you if that is the case.',
        ),
      ],
    },
    {
      heading: 'What we may need to keep',
      blocks: [
        p(
          'We keep only what the law requires, for example tax invoices and payment records under UAE tax law, or information needed to deal with a legal claim. We keep it securely, use it only for that reason, and delete it when the period ends. We will tell you what we keep and why.',
        ),
      ],
    },
    {
      heading: 'If you connected through Facebook or WhatsApp',
      blocks: [
        p(
          'If you connected a WhatsApp Business number to HighMast with Facebook Login, you can also remove HighMast from your Facebook account under Settings and privacy, Settings, Business integrations. Removing it stops HighMast from using that connection. To have the data we already hold deleted as well, email us as shown above.',
        ),
        p(
          'Messages already delivered to your own WhatsApp app stay on your phone; you can delete them in WhatsApp. To stop a business messaging you, reply STOP or block the number in WhatsApp.',
        ),
      ],
    },
    {
      heading: 'More about your data',
      blocks: [
        p(
          'Our ',
          link('Privacy Policy', 'privacy'),
          ' explains what data we hold, why, and your other rights, such as getting a copy of your data or correcting it.',
        ),
      ],
    },
    contactSection('Data deletion request'),
  ],
}

export const LEGAL_PAGES: readonly LegalPage[] = [PRIVACY_PAGE, TERMS_PAGE, DATA_DELETION_PAGE]

export function legalPageByPath(path: string): LegalPage | undefined {
  const clean = path.replace(/^\/+|\/+$/g, '')
  return LEGAL_PAGES.find((pg) => pg.path === clean)
}
