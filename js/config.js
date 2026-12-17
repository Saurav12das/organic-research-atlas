// Site settings. Everything here is optional.
window.ATLAS_CONFIG = {
  // A public submission form. GitHub remains available when this is empty.
  submissionFormUrl: "",
  githubRepo: "Saurav12das/organic-research-atlas",
  // Visitor counting is off while `provider` is empty. To switch it on, create an
  // account with a cookie-free service and fill in one of:
  //   { provider: "goatcounter", code: "your-code" }
  //   { provider: "plausible", domain: "your-site.example" }
  // See js/lib/analytics.js for what is sent.
  analytics: { provider: "" },
  // Program workspaces (sign-in, teams, shared papers and findings). Off while `url` is empty.
  // Both values are public by design: the database's row-level security decides who may
  // read or change what. Never put the service_role key here. Setup: supabase/README.md.
  //   url: "https://<project-ref>.supabase.co"
  //   anonKey: the project's anon (or "publishable") key
  //   providers: optional extra sign-in buttons that are switched on in Supabase, e.g. ["github", "google"]
  supabase: { url: "", anonKey: "", providers: [] }
};
