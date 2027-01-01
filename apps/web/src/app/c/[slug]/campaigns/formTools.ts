/**
 * Where a form's address is pasted in each tool a website form is most often made with. Each step is
 * from the maker's own help page, read 1 Jan 2027; a tool whose page we could not read is not here.
 */
export interface FormTool {
  id: "wordpress" | "typeform" | "tally" | "other";
  name: string;
  /** One set of steps, or one for each of the plugins a WordPress form is made with. */
  ways: { name?: string; steps: string[] }[];
}

export const FORM_TOOLS: FormTool[] = [
  {
    id: "wordpress",
    name: "WordPress",
    ways: [
      {
        // elementor.com/help/zapier-elementor-integration
        name: "Elementor",
        steps: ["Open the form and find Actions After Submit.", "Add Webhook.", "Paste the address in Webhook, then save."],
      },
      {
        // wpforms.com/docs/how-to-install-and-use-the-webhooks-addon
        name: "WPForms (Elite)",
        steps: [
          "In the form: Settings, then Webhooks. Switch it on.",
          "Paste the address in Request URL.",
          "In Request Body, add each question. Save the form.",
        ],
      },
      {
        // wordpress.org/plugins/cf7-to-zapier
        name: "Contact Form 7",
        steps: ["Add the plugin CF7 to Webhook.", "In the form, open the Webhook tab.", "Paste the address in Webhook URL, then save."],
      },
    ],
  },
  {
    // help.typeform.com/hc/en-us/articles/360029573471
    id: "typeform",
    name: "Typeform",
    ways: [{ steps: ["In the form: Connect, then Webhooks.", "Press Add a webhook, paste the address and save.", "Switch it on."] }],
  },
  {
    // tally.so/help/webhooks
    id: "tally",
    name: "Tally",
    ways: [{ steps: ["Publish the form and open Integrations.", "Press Connect beside Webhooks.", "Paste the address and save."] }],
  },
  {
    id: "other",
    name: "Other",
    ways: [{ steps: ["Find where your form sends its answers.", "Choose to send them to an address, and paste this one.", "No such setting? Give the address to whoever made your website."] }],
  },
];
