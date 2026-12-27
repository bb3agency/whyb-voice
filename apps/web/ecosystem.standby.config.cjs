/**
 * The new web build on a second port, only while a deploy replaces the live process.
 *
 * `scripts/vps-deploy.sh deploy_web` starts it, sends the traffic to it (nginx knows the port,
 * infra/nginx/whyb.conf.template), replaces `whyb-web`, sends the traffic back and deletes it. It is
 * never saved in pm2's list, so a reboot does not bring it back. It serves a copy of the build,
 * because the live process needs the build's own directory under its final name meanwhile.
 */

const [live] = require("./ecosystem.config.cjs").apps;

module.exports = {
  apps: [
    {
      ...live,
      name: "whyb-web-standby",
      env: { ...live.env, PORT: 3001, WHYB_DIST_DIR: ".next-standby" },
    },
  ],
};
