'use strict';
/**
 * Initialises the databases with sample content and creates the first administrator.
 *   npm run setup                         -> sample content + admin user "admin" (random one-time password)
 *   npm run setup -- --admin=<username>   -> choose the admin username
 *   npm run setup -- --no-content         -> only create the admin user
 * The generated password is printed once and must be changed at first login.
 */
const { openRw } = require('./db');
const { randomToken } = require('./lib/crypto');
const { users } = require('./admin/users');
const repo = require('./admin/repo');

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
openRw('content'); openRw('inbox'); openRw('admin');

const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const daysFrom = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return d; };
const dt = (n, h) => `${iso(daysFrom(n))}T${String(h).padStart(2, '0')}:00`;

if (!args['no-content']) {
  const content = openRw('content');
  const empty = content.prepare('SELECT COUNT(*) AS n FROM articles').get().n === 0;
  if (empty) {
    repo.saveSettings({
      site_name: 'Cyber Security Alliance Nepal',
      tagline: 'Uniting Nepal for a safer digital future',
      announcement: 'Registration is open for the Nepal Cyber Security Summit.',
      announcement_url: '/events',
      hero_eyebrow: 'Cyber Security Alliance Nepal',
      hero_title: 'Building a secure and trusted digital Nepal — together.',
      hero_subtitle: 'We bring together government, banks, businesses, academia and citizens to reduce cyber risk through shared intelligence, practical tools and nationwide awareness.',
      hero_cta_label: 'Explore our programs', hero_cta_url: '/programs',
      stat_1_value: '50+', stat_1_label: 'Member organisations',
      stat_2_value: '10k+', stat_2_label: 'Citizens trained',
      stat_3_value: '120+', stat_3_label: 'Threat advisories shared',
      stat_4_value: '7', stat_4_label: 'Provinces reached',
      about_intro: 'Cyber Security Alliance Nepal (CSAN) is a non-profit, community-driven alliance dedicated to strengthening the cyber resilience of Nepal.\n\nWe work across sectors — financial services, telecom, government, education and civil society — to turn cyber security knowledge into **practical, measurable action**.',
      mission: 'To reduce cyber risk in Nepal by connecting people, sharing intelligence and delivering free, practical security programs for individuals, businesses and institutions.',
      vision: 'A Nepal where every citizen and organisation can use digital services with confidence.',
      contact_email: 'info@example.org', contact_phone: '+977-1-0000000', address: 'Kathmandu, Nepal',
      newsletter_blurb: 'Monthly threat advisories, events and practical security tips — no spam.',
      social_facebook: '', social_linkedin: '', social_x: '', social_youtube: '',
    });

    const articles = [
      ['Alliance launches nationwide Cyber Hygiene Campaign', 'News', 'A year-long campaign bringing free cyber safety workshops to schools, cooperatives and local governments across all seven provinces.', true, -2],
      ['Advisory: Rise in QR-code payment fraud targeting merchants', 'Advisory', 'Fraudsters are pasting fake QR stickers over genuine merchant codes. Here is how merchants and customers can stay safe.', true, -6],
      ['Five steps every small business should take this quarter', 'Guide', 'Multi-factor authentication, backups, patching, phishing awareness and an incident contact list — a practical checklist for SMEs.', true, -12],
      ['Why shared threat intelligence matters for Nepal’s banks', 'Insight', 'Attackers reuse infrastructure across institutions. Sharing indicators early turns one bank’s incident into everyone’s defence.', false, -20],
      ['Alliance welcomes new academic members', 'Press Release', 'Universities and colleges join the alliance to strengthen the national cyber security talent pipeline.', false, -34],
      ['Recognising and reporting social-media account takeovers', 'Guide', 'Account takeover scams are spreading through messaging apps. Learn the warning signs and how to recover your account.', false, -41],
    ];
    for (const [title, category, excerpt, featured, d] of articles) {
      repo.create('articles', {
        title, category, excerpt, featured: featured ? 1 : 0, status: 'published', author: 'CSAN Editorial Team', cover_image: '',
        published_at: iso(daysFrom(d)),
        body: `${excerpt}\n\n## Key points\n\n- Enable multi-factor authentication on every important account.\n- Verify requests for money or credentials through a second channel.\n- Report suspicious activity to your bank and to the alliance.\n\n> Security is a shared responsibility — every report helps protect someone else.\n\n*This is sample content. Edit or replace it from the admin CMS.*`,
      });
    }

    const events = [
      ['Nepal Cyber Security Summit', 'Hybrid', 'Kathmandu & online', 30, 9, 'The flagship annual gathering of CISOs, regulators, researchers and students.'],
      ['Phishing Defence Workshop for SMEs', 'In-person', 'Lalitpur', 12, 14, 'A hands-on half-day workshop on recognising and stopping phishing attacks.'],
      ['Webinar: Securing Mobile Banking', 'Online', 'Online (link on registration)', 20, 16, 'Practical guidance for customers and fintech teams on mobile banking security.'],
      ['Women in Cyber Nepal Meetup', 'In-person', 'Pokhara', -15, 15, 'Networking and mentoring for women building careers in cyber security.'],
    ];
    for (const [title, mode, location, d, h, summary] of events) {
      repo.create('events', {
        title, mode, location, summary, status: 'published', registration_url: '', cover_image: '',
        starts_at: dt(d, h), ends_at: dt(d, h + 3),
        body: `${summary}\n\n### Who should attend\n\nSecurity professionals, IT teams, business owners and students.\n\n*Sample event — edit it from the admin CMS.*`,
      });
    }

    const programs = [
      ['Cyber Hygiene for Citizens', 'users', 'individuals', 'Free awareness sessions and multilingual guides that help every citizen stay safe online.'],
      ['SME Cyber Shield', 'shield', 'businesses', 'A practical baseline security toolkit and mentoring for small and medium enterprises.'],
      ['Financial Sector Threat Sharing', 'network', 'organizations', 'Trusted, timely exchange of threat indicators among banks, financial institutions and fintechs.'],
      ['Cyber Security in Schools', 'graduation', 'individuals', 'Age-appropriate digital safety curriculum and teacher training for schools.'],
      ['Incident Response Readiness', 'alert', 'organizations', 'Table-top exercises, playbooks and peer support to help organisations respond faster.'],
      ['Policy & Standards Advocacy', 'bank', 'organizations', 'Working with regulators and industry to shape practical, risk-based security policy.'],
    ];
    programs.forEach(([title, icon, audience, summary], i) => repo.create('programs', {
      title, icon, audience, summary, sort_order: i, status: 'published',
      body: `${summary}\n\n## What we offer\n\n- Free resources and templates\n- Expert-led sessions\n- Community support\n\n*Sample program — edit it from the admin CMS.*`,
    }));

    const resources = [
      ['Personal Online Safety Checklist', 'Checklist', 'individuals'],
      ['SME Baseline Security Toolkit', 'Toolkit', 'businesses'],
      ['Incident Response Plan Template', 'Policy Template', 'organizations'],
      ['Password & MFA Guide', 'Guide', 'all'],
      ['Ransomware Readiness Assessment', 'Checklist', 'organizations'],
      ['Spotting Scams in Messaging Apps', 'Guide', 'individuals'],
    ];
    resources.forEach(([title, type, audience], i) => repo.create('resources', {
      title, type, audience, sort_order: i, status: 'published', file: '', url: '/news',
      summary: 'A concise, practical resource you can apply today. Replace this link with the real document from the CMS.',
    }));
    console.log('Sample content created.');
  } else {
    console.log('Content already present - skipped sample content.');
  }
}

const username = typeof args.admin === 'string' ? args.admin : 'admin';
if (!users.byUsername(username)) {
  const password = randomToken(15) + 'aA1!';
  users.create({ username, name: 'Administrator', email: '', role: 'admin', password, mustChange: true });
  console.log('\n================ FIRST ADMIN ACCOUNT ================');
  console.log(` username: ${username}`);
  console.log(` password: ${password}`);
  console.log(' You must change this password and enrol MFA at first login.');
  console.log('=====================================================\n');
} else {
  console.log(`User "${username}" already exists - not modified.`);
}
