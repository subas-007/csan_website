'use strict';
/**
 * Declarative definitions for every CMS-managed collection. The admin CRUD screens, form
 * validation and persistence are generated from these definitions, so table/column names used
 * in SQL only ever come from this file - never from request input.
 */
const STATUS = { name: 'status', label: 'Status', type: 'select', options: ['draft', 'published'], default: 'draft', required: true };
const SORT = { name: 'sort_order', label: 'Display order', type: 'number', default: 0, min: -1000, max: 1000, help: 'Lower numbers appear first.' };
const AUDIENCE = { name: 'audience', label: 'Audience', type: 'select', required: true, default: 'all',
  options: ['all', 'individuals', 'businesses', 'organizations'] };
const ICONS = ['shield', 'lock', 'users', 'graduation', 'alert', 'network', 'search', 'globe', 'cpu', 'bank'];

const types = {
  articles: {
    label: 'News & Insights', singular: 'Article', slugFrom: 'title', icon: 'news',
    listColumns: ['title', 'category', 'published_at', 'status'], orderBy: 'published_at DESC, id DESC',
    searchColumns: ['title', 'excerpt'],
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, max: 160 },
      { name: 'category', label: 'Category', type: 'select', required: true, default: 'News',
        options: ['News', 'Press Release', 'Advisory', 'Insight', 'Guide', 'Report'] },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea', max: 400, help: 'Shown on cards and in search results.' },
      { name: 'body', label: 'Body', type: 'markdown', max: 60000 },
      { name: 'cover_image', label: 'Cover image', type: 'image' },
      { name: 'author', label: 'Author', type: 'text', max: 120 },
      { name: 'published_at', label: 'Publish date', type: 'date', required: true, default: () => new Date().toISOString().slice(0, 10) },
      { name: 'featured', label: 'Feature on home page', type: 'checkbox' },
      STATUS,
    ],
  },
  events: {
    label: 'Events', singular: 'Event', slugFrom: 'title', icon: 'calendar',
    listColumns: ['title', 'starts_at', 'mode', 'status'], orderBy: 'starts_at DESC', searchColumns: ['title', 'location'],
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, max: 160 },
      { name: 'summary', label: 'Summary', type: 'textarea', max: 400 },
      { name: 'body', label: 'Details', type: 'markdown', max: 30000 },
      { name: 'starts_at', label: 'Starts', type: 'datetime', required: true },
      { name: 'ends_at', label: 'Ends', type: 'datetime' },
      { name: 'mode', label: 'Format', type: 'select', options: ['In-person', 'Online', 'Hybrid'], default: 'In-person', required: true },
      { name: 'location', label: 'Location / platform', type: 'text', max: 200 },
      { name: 'registration_url', label: 'Registration link', type: 'url', max: 500 },
      { name: 'cover_image', label: 'Cover image', type: 'image' },
      STATUS,
    ],
  },
  programs: {
    label: 'Programs', singular: 'Program', slugFrom: 'title', icon: 'layers',
    listColumns: ['title', 'audience', 'sort_order', 'status'], orderBy: 'sort_order ASC, title ASC', searchColumns: ['title', 'summary'],
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, max: 120 },
      { name: 'icon', label: 'Icon', type: 'select', options: ICONS, default: 'shield', required: true },
      { name: 'summary', label: 'Summary', type: 'textarea', max: 300 },
      { name: 'body', label: 'Description', type: 'markdown', max: 30000 },
      AUDIENCE, SORT, STATUS,
    ],
  },
  resources: {
    label: 'Resources', singular: 'Resource', icon: 'book',
    listColumns: ['title', 'type', 'audience', 'status'], orderBy: 'sort_order ASC, id DESC', searchColumns: ['title', 'summary'],
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, max: 160 },
      { name: 'type', label: 'Type', type: 'select', options: ['Guide', 'Toolkit', 'Checklist', 'Report', 'Policy Template', 'Video'], default: 'Guide', required: true },
      { name: 'summary', label: 'Summary', type: 'textarea', max: 400 },
      AUDIENCE,
      { name: 'url', label: 'External link', type: 'url', max: 500, help: 'Either an external link or an uploaded file.' },
      { name: 'file', label: 'File (PDF or image)', type: 'file' },
      SORT, STATUS,
    ],
  },
  partners: {
    label: 'Partners', singular: 'Partner', icon: 'handshake',
    listColumns: ['name', 'tier', 'sort_order', 'status'], orderBy: 'sort_order ASC, name ASC', searchColumns: ['name'],
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, max: 120 },
      { name: 'tier', label: 'Tier', type: 'select', options: ['Founding', 'Strategic', 'Community', 'Academic'], default: 'Community', required: true },
      { name: 'logo', label: 'Logo', type: 'image' },
      { name: 'website', label: 'Website', type: 'url', max: 300 },
      SORT, STATUS,
    ],
  },
  team: {
    label: 'Leadership', singular: 'Member', icon: 'users',
    listColumns: ['name', 'role', 'sort_order', 'status'], orderBy: 'sort_order ASC, name ASC', searchColumns: ['name', 'role'],
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, max: 120 },
      { name: 'role', label: 'Role', type: 'text', max: 120 },
      { name: 'bio', label: 'Short bio', type: 'textarea', max: 600 },
      { name: 'photo', label: 'Photo', type: 'image' },
      { name: 'linkedin', label: 'LinkedIn URL', type: 'url', max: 300 },
      SORT, STATUS,
    ],
  },
};

/** Site-wide settings editable by administrators. */
const settingsGroups = [
  { title: 'General', fields: [
    { name: 'site_name', label: 'Site name', type: 'text', max: 100 },
    { name: 'tagline', label: 'Tagline', type: 'text', max: 160 },
    { name: 'announcement', label: 'Announcement bar (leave empty to hide)', type: 'text', max: 200 },
    { name: 'announcement_url', label: 'Announcement link', type: 'url', max: 300 },
  ] },
  { title: 'Home page hero', fields: [
    { name: 'hero_eyebrow', label: 'Eyebrow text', type: 'text', max: 80 },
    { name: 'hero_title', label: 'Headline', type: 'text', max: 140 },
    { name: 'hero_subtitle', label: 'Sub-headline', type: 'textarea', max: 400 },
    { name: 'hero_cta_label', label: 'Primary button label', type: 'text', max: 40 },
    { name: 'hero_cta_url', label: 'Primary button link', type: 'url', max: 300 },
  ] },
  { title: 'Impact numbers', fields: [1, 2, 3, 4].flatMap((n) => [
    { name: `stat_${n}_value`, label: `Stat ${n} value`, type: 'text', max: 20 },
    { name: `stat_${n}_label`, label: `Stat ${n} label`, type: 'text', max: 60 },
  ]) },
  { title: 'About', fields: [
    { name: 'about_intro', label: 'Introduction', type: 'markdown', max: 20000 },
    { name: 'mission', label: 'Mission', type: 'textarea', max: 600 },
    { name: 'vision', label: 'Vision', type: 'textarea', max: 600 },
  ] },
  { title: 'Membership', fields: [
    { name: 'fee_student', label: 'Student membership fee (NPR)', type: 'number', min: 0, max: 10000000, default: 500 },
    { name: 'fee_professional', label: 'Professional membership fee (NPR)', type: 'number', min: 0, max: 10000000, default: 2500 },
    { name: 'fee_corporate', label: 'Corporate membership fee (NPR)', type: 'number', min: 0, max: 10000000, default: 25000 },
    { name: 'payment_instructions', label: 'Payment instructions', type: 'textarea', max: 2000, help: 'Bank account, wallet or other details shown to applicants on the Join page.' },
    { name: 'payment_qr', label: 'Payment QR code', type: 'image', help: 'Image (PNG, JPG or WEBP) shown to applicants on the Join page.' },
  ] },
  { title: 'Contact & social', fields: [
    { name: 'contact_email', label: 'Public email', type: 'email', max: 120 },
    { name: 'contact_phone', label: 'Phone', type: 'text', max: 40 },
    { name: 'address', label: 'Address', type: 'text', max: 200 },
    { name: 'newsletter_blurb', label: 'Newsletter blurb', type: 'text', max: 200 },
    { name: 'social_facebook', label: 'Facebook URL', type: 'url', max: 300 },
    { name: 'social_linkedin', label: 'LinkedIn URL', type: 'url', max: 300 },
    { name: 'social_x', label: 'X / Twitter URL', type: 'url', max: 300 },
    { name: 'social_youtube', label: 'YouTube URL', type: 'url', max: 300 },
  ] },
];

module.exports = { types, settingsGroups, ICONS };
