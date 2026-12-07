switch (process.platform) {
  case 'linux':
    module.exports = require('./linux');
    break;
  case 'win32':
    module.exports = require('./windows');
    break;
  default:
    throw new Error('HexDisc solo es compatible con Linux y Windows.');
}
