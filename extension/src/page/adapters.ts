/**
 * What the big applicant tracking systems call their standard fields.
 *
 * Their field names are stable even when labels are vague ("Name", a bare
 * upload button), so these selectors are tried before the label rules.
 */

interface Adapter {
  host: RegExp;
  fields: [selector: string, key: string][];
}

const ADAPTERS: Adapter[] = [
  {
    host: /(^|\.)greenhouse\.io$/,
    fields: [
      ["#first_name", "first_name"],
      ["#last_name", "last_name"],
      ["#preferred_name", "preferred_name"],
      ["#email", "email"],
      ["#phone", "phone"],
      ["#candidate-location, #job_application_location", "location"],
      ["input[type=file][id*='resume' i], input[type=file][name*='resume' i]", "resume"],
      ["input[type=file][id*='cover' i], input[type=file][name*='cover' i]", "cover_letter"],
    ],
  },
  {
    host: /(^|\.)lever\.co$/,
    fields: [
      ["input[name='name']", "full_name"],
      ["input[name='email']", "email"],
      ["input[name='phone']", "phone"],
      ["input[name='location']", "location"],
      ["input[name='org']", "current_company"],
      ["input[name='urls[LinkedIn]']", "linkedin"],
      ["input[name='urls[GitHub]']", "github"],
      ["input[name='urls[Portfolio]'], input[name='urls[Other]']", "website"],
      ["input[type=file][name='resume']", "resume"],
    ],
  },
  {
    host: /(^|\.)ashbyhq\.com$/,
    fields: [
      ["input[name='_systemfield_name']", "full_name"],
      ["input[name='_systemfield_email']", "email"],
      ["input[name='_systemfield_phone']", "phone"],
      ["input[name='_systemfield_location']", "location"],
      ["input[type=file][id='_systemfield_resume'], input[type=file][name='_systemfield_resume']", "resume"],
    ],
  },
  {
    host: /(^|\.)(myworkdayjobs|workday)\.com$/,
    fields: [
      ["[data-automation-id='legalNameSection_firstName']", "first_name"],
      ["[data-automation-id='legalNameSection_lastName']", "last_name"],
      ["[data-automation-id='email']", "email"],
      ["[data-automation-id='phone-number']", "phone"],
      ["[data-automation-id='addressSection_addressLine1']", "address"],
      ["[data-automation-id='addressSection_city']", "city"],
      ["[data-automation-id='addressSection_postalCode']", "postal_code"],
      ["[data-automation-id='countryDropdown']", "country"],
      ["[data-automation-id='addressSection_countryRegion']", "region"],
      ["[data-automation-id='phone-device-type']", "phone_type"],
      ["[data-automation-id='countryPhoneCode'] input, button[data-automation-id='countryPhoneCode']", "phone_code"],
      ["[data-automation-id='formField-source'] input, button[data-automation-id='sourceDropdown']", "how_heard"],
      ["[data-automation-id='file-upload-input-ref']", "resume"],
    ],
  },
];

/** Element -> answer key for the fields this page's tracking system names; empty on other sites. */
export function adapterKeys(root: Document | HTMLElement, host: string): Map<Element, string> {
  const keys = new Map<Element, string>();
  const adapter = ADAPTERS.find((a) => a.host.test(host));
  if (!adapter) return keys;
  for (const [selector, key] of adapter.fields) {
    root.querySelectorAll(selector).forEach((el) => {
      if (!keys.has(el)) keys.set(el, key);
    });
  }
  return keys;
}
