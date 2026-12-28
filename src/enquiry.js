// POST /api/enquiry: the contact form, the Get started form and the newsletter sign-up.
// Emails each one to the team through Resend, then sends the person an automatic reply.
//
// Cloudflare > Workers & Pages > gcwealth-website > Settings > Variables and secrets:
//   RESEND_API_KEY  your Resend API key (add as a Secret)
//   TO_EMAIL        where enquiries go, comma-separated (set in wrangler.jsonc)
//   FROM_EMAIL      a sender on your verified Resend domain (set in wrangler.jsonc)
//   TURNSTILE_SECRET  the secret key of the Turnstile widget (add as a Secret). Until it's added,
//                     tokens are required but not confirmed, so a bot can make one up.

import TEAM from "../data/team.json";
import { BRAND, botCheckPassed, customerEmail, customerSender, detailsTable, overLimit, sendEmail, teamAddresses, validEmail } from "./mail.js";

// Australian mobile, landline, 13/1300/1800, or an overseas number written with + and country code.
// Keep in step with validPhone() in public/assets/js/site.js.
export function validPhone(raw) {
  const n = String(raw).replace(/[\s().-]/g, "");
  return /^(?:\+?610?|0)[23478]\d{8}$/.test(n) || /^1[38]00\d{6}$/.test(n) || /^13\d{4}$/.test(n) ||
    /^\+(?!61)[1-9]\d{7,14}$/.test(n);
}

const TYPES = ["contact", "get-started", "newsletter", "health-check", "referral", "guide"];
// Referral form: a business partner with an agreement, a business asking for one (no client details), or a friend or relative.
const REFERRAL_KINDS = ["agreement", "setup", "personal"];
// Get started: a visitor who calls, texts or emails a broker straight from the page (recorded for the office).
const DIRECT = { Call: "call", Text: "text", Email: "email" };
const BROKER_NAMES = TEAM.people.filter((p) => p.client_facing !== false).map((p) => p.name);
const queenslandTime = () => new Date().toLocaleString("en-AU", { timeZone: "Australia/Brisbane", dateStyle: "medium", timeStyle: "short" });
const GUIDE_PATH = "/assets/guides/gc-wealth-first-home-buyer-guide.pdf";

export async function handleEnquiry(request, env) {
  const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
  const reply = (ok, status, error) =>
    wantsJson
      ? Response.json(ok ? { ok: true } : { ok: false, error }, { status })
      : ok
        ? Response.redirect(new URL("/thanks", request.url).toString(), 303)
        : new Response(`${error || "Something went wrong."} Please go back and try again, or call ${BRAND.phone}.`, {
            status, headers: { "Content-Type": "text/plain; charset=utf-8" },
          });

  let form;
  try {
    form = await request.formData();
  } catch {
    return reply(false, 400, "The form couldn't be read.");
  }

  // Honeypot: bots fill hidden fields. Pretend it worked.
  if (String(form.get("website") || "").trim()) return reply(true, 200);

  const field = (key, max = 500) => String(form.get(key) || "").trim().slice(0, max);
  const type = TYPES.includes(field("type", 20)) ? field("type", 20) : "contact";
  const d = {
    goal: field("goal", 80),
    timeframe: field("timeframe", 60),
    amount: field("amount", 60),
    situation: field("situation", 80),
    name: field("name", 120),
    email: field("email", 200),
    phone: field("phone", 40),
    postcode: field("postcode", 10),
    contact_by: field("contact_by", 30),
    best_time: field("best_time", 60),
    message: field("message", 4000),
    consent: field("consent", 10),
    page: field("page", 200),
    lender: field("lender", 120),
    rate_type: field("rate_type", 60),
    current_rate: field("current_rate", 20),
    partner_name: field("partner_name", 120),
    partner_business: field("partner_business", 160),
    partner_type: field("partner_type", 60),
    client_name: field("client_name", 120),
    client_phone: field("client_phone", 40),
    client_email: field("client_email", 200),
    referral_kind: field("referral_kind", 20),
    direct: field("direct", 10),
    disclosed: field("disclosed", 10),
    updates: field("updates", 10),
    broker: field("broker", 80),
  };

  // Forms only count when sent by the page's own script (it asks for JSON). Bots post straight to this address: from
  // 19 Dec 2026 newsletter sign-ups in strangers' names used up the daily email limit, then the enquiry forms were flooded.
  if (!wantsJson) {
    return reply(false, 422, `To send this form, please turn on JavaScript or email ${teamAddresses(env)[0] || "us"}.`);
  }
  // On the live site the page always sends a Turnstile token. Refuse anything without one, even if TURNSTILE_SECRET
  // is missing (botCheckPassed below then can't confirm the token is genuine).
  const token = field("cf-turnstile-response", 2048);
  if (!token && new URL(request.url).hostname === new URL(BRAND.site).hostname) {
    return reply(false, 403, "We couldn't check that you're not a robot.");
  }

  if (!validEmail(d.email)) return reply(false, 422, "Enter a valid email address.");
  if (type === "referral") {
    // Business referrers need a referral agreement before they pass on a client's details (NCCP Regulations reg 25(5)).
    // Without one, we only take the referrer's details to set an agreement up. Friends and family don't need one.
    if (!REFERRAL_KINDS.includes(d.referral_kind)) return reply(false, 422, "Please choose which describes you.");
    if (!d.partner_name) return reply(false, 422, "Please add your name.");
    if (!validPhone(d.phone)) return reply(false, 422, "Enter a valid phone number.");
    if (d.referral_kind !== "personal" && !d.partner_business) return reply(false, 422, "Please add your business name.");
    if (d.referral_kind === "personal") d.partner_business = d.partner_type = "";
    if (d.referral_kind === "setup") {
      d.client_name = d.client_phone = d.client_email = d.goal = d.consent = "";
    } else {
      if (!d.client_name) return reply(false, 422, "Please add the name of the person you're referring.");
      if (!validPhone(d.client_phone)) return reply(false, 422, "Enter a valid phone number for the person you're referring.");
      if (d.client_email && !validEmail(d.client_email)) return reply(false, 422, "Check the email address of the person you're referring.");
      if (d.consent !== "yes") return reply(false, 422, "Please confirm they've agreed to you sharing their details.");
      // Referrers must tell the client about any benefit they receive, and can't charge them (reg 25(5)).
      if (d.referral_kind === "agreement" && d.disclosed !== "yes") {
        return reply(false, 422, "Please confirm you've told them about any benefit you receive for the referral.");
      }
    }
  } else if (type === "guide") {
    if (!d.name) return reply(false, 422, "Please add your name.");
  } else if (type !== "newsletter") {
    if (!d.name) return reply(false, 422, "Please add your name.");
    if (!validPhone(d.phone)) return reply(false, 422, "Enter a valid phone number.");
  }
  if (type === "get-started" && d.direct && (!DIRECT[d.direct] || !BROKER_NAMES.includes(d.broker))) {
    return reply(false, 422, "That broker couldn't be found.");
  }
  if (type !== "get-started") d.direct = "";
  if ((type === "get-started" || type === "health-check") && d.consent !== "yes") {
    return reply(false, 422, "Please confirm we can contact you about your enquiry.");
  }

  if (!env.RESEND_API_KEY || !env.TO_EMAIL || !env.FROM_EMAIL) return reply(false, 500, "Email isn't set up yet.");
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!(await botCheckPassed(env, token, ip))) {
    return reply(false, 403, "We couldn't check that you're not a robot.");
  }
  // ENQUIRY_IP_LIMIT is only set when testing locally (tests/check.py sends more than a visitor would).
  if (await overLimit("enquiry-ip", ip, Number(env.ENQUIRY_IP_LIMIT) || 8, 3600)) return reply(false, 429, "Too many messages from here just now.");
  if (await overLimit("enquiry-email", d.email.toLowerCase(), 4, 3600)) return reply(false, 429, "Too many messages from this email address just now.");

  let team;
  if (type === "newsletter") {
    team = {
      subject: `Newsletter sign-up: ${d.email}`,
      ...detailsTable("Newsletter sign-up (add to the mailing list)", [["Email", d.email], ["Signed up on", d.page]]),
    };
  } else if (type === "get-started" && d.direct) {
    // The visitor is calling, texting or emailing the broker themselves: this is the office's record of it.
    const verb = DIRECT[d.direct];
    team = {
      subject: `Direct contact: ${d.name} chose to ${verb} ${d.broker}${d.goal ? " (" + d.goal.toLowerCase() + ")" : ""}`,
      ...detailsTable("Direct contact from the website", [
        ["Direct contact", `${d.name} chose to ${verb} ${d.broker} from the Get started page on ${queenslandTime()} (Queensland time). They contacted the broker themselves rather than sending the form.`],
        ["Broker", d.broker], ["How", d.direct],
        ["Looking to", d.goal], ["Timeframe", d.timeframe], ["Rough loan amount", d.amount], ["Situation", d.situation],
        ["Name", d.name], ["Email", d.email], ["Phone", d.phone], ["Postcode", d.postcode], ["Message", d.message], ["Agreed to be contacted", "Yes"],
      ]),
    };
  } else if (type === "get-started") {
    team = {
      subject: `New enquiry${d.broker ? " for " + d.broker : ""}: ${d.name}${d.goal ? ", " + d.goal.toLowerCase() : ""}${d.timeframe ? " (" + d.timeframe.toLowerCase() + ")" : ""}`,
      ...detailsTable("Get started enquiry", [
        ["Looking to", d.goal], ["Timeframe", d.timeframe], ["Rough loan amount", d.amount], ["Situation", d.situation],
        ["Name", d.name], ["Email", d.email], ["Phone", d.phone], ["Postcode", d.postcode],
        ["Prefers", d.contact_by], ["Preferred time", d.best_time], ["Message", d.message], ["Asked for", d.broker], ["Agreed to be contacted", "Yes"],
      ]),
    };
  } else if (type === "health-check") {
    team = {
      subject: `Loan health check: ${d.name}${d.lender ? " (" + d.lender + ")" : ""}`,
      ...detailsTable("Loan health check request", [
        ["Current lender", d.lender], ["Roughly owes", d.amount], ["Rate type", d.rate_type], ["Current rate", d.current_rate ? d.current_rate + "%" : ""],
        ["Loan is for", d.situation], ["Main reason", d.goal], ["Name", d.name], ["Email", d.email], ["Phone", d.phone], ["Agreed to be contacted", "Yes"],
      ]),
    };
  } else if (type === "referral" && d.referral_kind === "setup") {
    team = {
      subject: `Referral agreement request: ${d.partner_name}${d.partner_business ? " (" + d.partner_business + ")" : ""}`,
      ...detailsTable("Referral agreement request", [
        ["Name", d.partner_name], ["Business", d.partner_business], ["Profession", d.partner_type], ["Email", d.email], ["Phone", d.phone],
        ["Notes", d.message], ["Asked for", "A written referral agreement. The form takes no client details until one is in place."],
      ]),
    };
  } else if (type === "referral") {
    const personal = d.referral_kind === "personal";
    team = {
      subject: `New referral from ${d.partner_name}${personal ? " (friend or family)" : d.partner_business ? " (" + d.partner_business + ")" : ""}: ${d.client_name}`,
      ...detailsTable("Referral", [
        ["Referred by", d.partner_name],
        ...(personal ? [] : [["Business", d.partner_business], ["Profession", d.partner_type]]),
        ["Their email", d.email], ["Their phone", d.phone],
        ["Referring", d.client_name], ["Phone", d.client_phone], ["Email", d.client_email], ["Needs", d.goal], ["Notes", d.message],
        ["Consent to share details", "Confirmed by the referrer"],
        ...(personal ? [] : [["Referral benefit disclosed to client", "Confirmed by the referrer (and no fee charged to the client)"]]),
        ["Referred as", personal
          ? "Friend or family member, not through a business"
          : "Business partner who says a referral agreement is in place: check the referrer register before acting"],
      ]),
    };
  } else if (type === "guide") {
    team = {
      subject: `First home buyer guide requested: ${d.name}`,
      ...detailsTable("First home buyer guide request", [["Name", d.name], ["Email", d.email], ["Phone", d.phone], ["Wants updates by email", d.updates === "yes" ? "Yes (add to mailing list)" : "No"]]),
    };
  } else {
    team = {
      subject: `Website message: ${d.name}`,
      ...detailsTable("Contact form message", [["Name", d.name], ["Email", d.email], ["Phone", d.phone], ["Message", d.message], ["Sent from", d.page]]),
    };
  }

  const sent = await sendEmail(env, { from: env.FROM_EMAIL, to: teamAddresses(env), reply_to: d.email, ...team });
  if (!sent) return reply(false, 502, "Your message didn't send.");

  // The automatic reply, so they know it arrived and what happens next. If it fails, the enquiry still went through.
  // No automatic reply when they're contacting a broker directly: they're already talking to us.
  if (d.direct) return reply(true, 200);
  try {
    await sendEmail(env, autoReply(env, type, d));
  } catch (err) {
    console.error("auto-reply", err);
  }
  return reply(true, 200);
}

export function autoReply(env, type, d) {
  const first = (d.name || "").split(/\s+/)[0];
  let mail;
  if (type === "guide") {
    mail = customerEmail({
      heading: `Your first home buyer guide`,
      paragraphs: [
        `Thanks${first ? ", " + first : ""}. Here's your guide: ${BRAND.site}${GUIDE_PATH}`,
        "It covers the grant and stamp duty help in every state and territory, the 5% Deposit Scheme, the costs to plan for, and a checklist of documents lenders ask for. Government schemes change, so check the date on the guide.",
      ],
      after: [`When you're ready to talk it through, reply to this email or call us on ${BRAND.phone}.`],
    });
    return { ...customerSender(env), to: [d.email], subject: "Your first home buyer guide", html: mail.html, text: mail.text, attachments: mail.attachments };
  }
  if (type === "referral" && d.referral_kind === "setup") {
    mail = customerEmail({
      heading: `Thanks${d.partner_name ? ", " + d.partner_name.split(/\s+/)[0] : ""}. We'll be in touch.`,
      paragraphs: [
        "We'll contact you shortly to set up a written referral agreement with your business.",
        "Once it's in place, you can refer clients through our website or by calling us. Please don't send us any client details until then.",
      ],
      after: [`Questions? Reply to this email or call us on ${BRAND.phone}.`],
    });
    return { ...customerSender(env), to: [d.email], subject: "Setting up your referral agreement", html: mail.html, text: mail.text, attachments: mail.attachments };
  }
  if (type === "referral") {
    mail = customerEmail({
      heading: `Thanks${d.partner_name ? ", " + d.partner_name.split(/\s+/)[0] : ""}. We've got your referral.`,
      paragraphs: [
        `A broker will contact ${d.client_name || "them"} shortly, and we'll let you know once the first conversation has happened.`,
      ],
      after: [`Questions? Reply to this email or call us on ${BRAND.phone}.`],
    });
    return { ...customerSender(env), to: [d.email], subject: "We've got your referral", html: mail.html, text: mail.text, attachments: mail.attachments };
  }
  if (type === "newsletter") {
    mail = customerEmail({
      heading: "You're on the list",
      paragraphs: [`Thanks for signing up. We'll email you occasional rate updates and finance tips from ${BRAND.name}.`,
        "If you didn't sign up, or change your mind, reply to this email and we'll take you off the list."],
    });
  } else {
    mail = customerEmail({
      heading: `Thanks${first ? ", " + first : ""}. We've got your enquiry.`,
      paragraphs: [
        `A broker will be in touch shortly${{ "Phone call": " by phone", "Email": " by email", "Text message": " by text" }[d.contact_by] || ""}.`,
        "To make the first conversation quicker, it helps to have a rough idea of your income, your regular expenses, any debts, and the property or purchase you have in mind. There's no need to send documents yet.",
      ],
      after: [`If anything changes, reply to this email or call us on ${BRAND.phone}.`],
    });
  }
  return {
    ...customerSender(env),
    to: [d.email],
    subject: type === "newsletter" ? `You're on the ${BRAND.name} list` : `We've got your enquiry`,
    html: mail.html,
    text: mail.text,
    attachments: mail.attachments,
  };
}
