with question_templates (
  template_index,
  title,
  domain,
  payout_usd,
  est_minutes,
  prompt,
  writing_guidance,
  options,
  rules
) as (
  values
    (
      0,
      'Opinion Poll: Morning Commute & Matatu Fares',
      'Surveys & Research',
      0.25::numeric,
      3,
      'Opinion Poll (3 mins): How has your daily commute time in your town or city changed over the past 6 months?',
      'Write at least 70 words describing your typical weekday commute route, peak-hour traffic or matatu fare changes, and why you selected your answer.',
      jsonb_build_array('Significantly Faster', 'About the Same', 'Slightly Slower', 'Much Slower Due to Traffic'),
      jsonb_build_array(
        'Select the option that best reflects your regular weekday commute.',
        'Provide a clear, 70+ word explanation grounded in local commute conditions.'
      )
    ),
    (
      1,
      'Household Energy & Cooking Fuel Questionnaire',
      'Surveys & Research',
      0.45::numeric,
      3,
      'Demographic & Household Study (3 mins): What is the primary cooking energy source used in your household during weekdays?',
      'Write at least 70 words explaining your household cooking fuel choice, refill or electricity cost considerations, and how frequently you use secondary backup fuels.',
      jsonb_build_array('LPG Gas Cylinder (6kg / 13kg)', 'Electric Induction / Coil Cooker', 'Briquettes / Charcoal', 'Solar / Biogas System'),
      jsonb_build_array(
        'Reflect primary weekday household usage accurately.',
        'Check that no personal home address details are entered in your written explanation.'
      )
    ),
    (
      2,
      'Digital Banking & Micro-Savings Product Feedback Form',
      'Surveys & Research',
      0.85::numeric,
      5,
      'Product Feedback Study (5 mins): When choosing a mobile savings lock-box (e.g., M-Shwari, KCB M-Pesa, or SACCO app), what drives your trust most?',
      'Write at least 70 words evaluating the security, interest transparency, and liquidity features that influence your trust in Kenyan mobile savings products.',
      jsonb_build_array('CBK Regulation & Bank Backing', 'Transparent Annual Interest Rate', 'Emergency Withdrawal Flexibility', 'Zero Ledger Maintenance Fees'),
      jsonb_build_array(
        'Evaluate product attributes from an end-user consumer perspective.',
        'Ensure response aligns with Kenyan mobile finance offerings.',
        'Provide a detailed 70+ word rationale supporting your selection.'
      )
    ),
    (
      3,
      'E-Commerce Checkout & Delivery Experience Survey',
      'Surveys & Research',
      1.25::numeric,
      6,
      'UX Research Study (6 mins): What is the #1 reason you abandon an online shopping cart on Kenyan e-commerce stores?',
      'Write at least 70 words describing a real or realistic online checkout friction point in Kenya, including rider delivery fees, M-Pesa pay-on-delivery trust, or delivery ETAs.',
      jsonb_build_array('High Last-Mile Rider Delivery Fee', 'No Pay-on-Delivery M-Pesa Option', 'Unclear Delivery Window', 'Mandatory Account Creation'),
      jsonb_build_array(
        'Base selection on actual online ordering experience in the last 90 days.',
        'Confirm all mandatory study attention checks are satisfied.',
        'Include a thorough 70+ word consumer UX explanation.'
      )
    ),
    (
      4,
      'Comprehensive East African Youth Employment & Remote Work Study',
      'Surveys & Research',
      2.40::numeric,
      12,
      'Long-Form Research Study (12 mins): Which digital skill or infrastructure upgrade would most increase your monthly remote earning potential?',
      'Write at least 70 words analyzing how internet reliability, AI QA training, or cross-border payment rails impact remote digital work opportunities in East Africa.',
      jsonb_build_array('Affordable High-Speed Fiber / 5G', 'AI Data Annotation & QA Certification', 'Cross-Border USD/KES Payment Rails', 'Laptop / Workstation Financing'),
      jsonb_build_array(
        'Complete demographic consistency check across career stage and region.',
        'Verify thoughtful evaluation of primary economic barrier.',
        'Confirm full compliance with the 70-word analytical requirement.'
      )
    ),
    (
      5,
      'Consumer Healthcare & Pharmacy Access Multi-Part Survey',
      'Surveys & Research',
      2.85::numeric,
      14,
      'Multi-Section Health Access Study (14 mins): How do you typically verify that a neighborhood chemist or pharmacy is licensed before purchasing prescription medicine?',
      'Write at least 70 words explaining how consumers check pharmacy legitimacy, pharmacist guidance, and packaging authenticity without sharing private medical records.',
      jsonb_build_array('Pharmacy & Poisons Board QR/License Display', 'Hospital / Doctor Referral', 'Established National Pharmacy Chain', 'Pharmacist Consultation Quality'),
      jsonb_build_array(
        'Verify realistic consumer behavior without sharing personal medical records.',
        'Ensure all multi-section study criteria are reviewed.',
        'Provide a clear, 70+ word explanation of your verification habits.'
      )
    ),
    (
      6,
      'Sentiment & Context Check: Kenyan Premier League Match Post',
      'Surveys & Research',
      0.30::numeric,
      3,
      'Fan Commentary Study (3 mins): Classify the tone of this match post — "Gor Mahia second-half pressing today was pure class, deserved all 3 points!"',
      'Write at least 70 words analyzing the emotional tone, football terminology ("second-half pressing", "pure class"), and why the post is unambiguously positive rather than sarcastic.',
      jsonb_build_array('Positive / Enthusiastic', 'Neutral / Informational', 'Negative / Critical', 'Sarcastic'),
      jsonb_build_array(
        'Assess emotional polarity accurately.',
        'Support your sentiment tag with at least 70 words of textual evidence.'
      )
    ),
    (
      7,
      'Kiswahili News Headline Fluency & Grammar Audit',
      'NLP & Swahili QA',
      0.60::numeric,
      4,
      'Sentence: "Wakulima wa kahawa katika kaunti ya Nyeri wamepongeza mpango mpya wa malipo ya moja kwa moja." — Rate standard Kiswahili grammatical fluency.',
      'Write at least 70 words evaluating the Kiswahili noun-class agreement (ngeli ya A-WA and U-I), tense markers ("wamepongeza"), and natural journalistic phrasing.',
      jsonb_build_array('Natural Standard Kiswahili (5/5)', 'Minor Preposition Issue (4/5)', 'Awkward Machine Translation (2/5)', 'Ungrammatical (1/5)'),
      jsonb_build_array(
        'Check noun-class agreement ("Wakulima... wamepongeza", "mpango mpya").',
        'Confirm standard Kiswahili orthography without Sheng mixing in your review.'
      )
    ),
    (
      8,
      'KPLC Prepaid Token SMS Field Extraction Check',
      'Document OCR',
      0.55::numeric,
      4,
      'SMS Text: "MTR: 14290881234 • TOKEN: 4829-1049-8821-3304-9102 • UNITS: 42.6 KWH • AMT: KES 1,200.00" — Validate 20-digit token integrity.',
      'Write at least 70 words confirming the 11-digit meter format, the five 4-digit token blocks, the KWH unit decimal precision, and the KES tariff amount.',
      jsonb_build_array('Valid 20-Digit Token & Units', 'Truncated Token Digits', 'Meter Number Mismatch', 'Corrupted KWH Value'),
      jsonb_build_array(
        'Count all five 4-digit token blocks (20 digits total).',
        'Confirm meter number is 11 digits and units match numeric float.'
      )
    ),
    (
      9,
      'Nairobi CBD & Westlands Matatu Stage Pin Verification',
      'Geo & Maps',
      0.70::numeric,
      4,
      'Map Pin: "Odeon Cinema Stage (Route 46 / Kawangware) • Lat: -1.2836, Lng: 36.8245" — Confirm street-corner accuracy.',
      'Write at least 70 words verifying the surrounding CBD landmarks (Tom Mboya Street, Latema Road, Odeon Cinema), route signage, and pedestrian boarding safety.',
      jsonb_build_array('Exact Stage Location', 'Pin Shifted >50m', 'Duplicate Stage Pin', 'Closed / Relocated Stage'),
      jsonb_build_array(
        'Verify intersection alignment near Tom Mboya St / Latema Rd.',
        'Confirm route number corresponds to active Nairobi stage signage.'
      )
    ),
    (
      10,
      'Swahili Voice Prompt Accent & Clarity Tagging',
      'Audio & Speech',
      0.95::numeric,
      4,
      'Transcript Clip: "Karibu katika huduma yetu ya wateja, tafadhali bonyeza namba moja kuendelea." — Classify speaker dialect & clarity.',
      'Write at least 70 words describing the IVR customer-service phrasing, pronunciation clarity, pacing for telephone callers, and absence of disruptive background noise.',
      jsonb_build_array('Clear Coastal / Standard Swahili', 'Clear Upcountry / Nairobi Swahili', 'Background Matatu Noise', 'Clipped Audio Ending'),
      jsonb_build_array(
        'Verify transcript matches spoken words verbatim.',
        'Flag background traffic noise only if intelligibility drops below 90%.'
      )
    )
),
generated_tasks as (
  select
    task_index,
    template_index,
    title,
    domain,
    payout_usd,
    est_minutes,
    prompt,
    writing_guidance,
    options,
    rules,
    ((task_index - 3) / 11) + 1 as cohort
  from generate_series(3, 209) as task_series(task_index)
  join question_templates
    on question_templates.template_index = ((task_index - 3) % 11)
),
priced_tasks as (
  select
    *,
    least(
      3.00::numeric,
      greatest(0.10::numeric, payout_usd + ((task_index % 5) - 2) * 0.05)
    ) as final_payout_usd
  from generated_tasks
)
insert into public.task_catalog (
  code,
  title,
  domain,
  payout_kes,
  est_minutes,
  prompt,
  writing_guidance,
  options,
  rules,
  is_active,
  created_at
)
select
  substr(md5('kazipulse-generated-task-' || task_index::text), 1, 24),
  case when cohort > 1 then title || ' (Cohort #' || cohort || ')' else title end,
  domain,
  greatest(13::numeric, round(final_payout_usd * 130)),
  est_minutes,
  prompt,
  writing_guidance,
  options,
  rules,
  true,
  statement_timestamp() - ((209 - task_index) * interval '1 microsecond')
from priced_tasks
on conflict (code) do nothing;
