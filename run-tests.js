const { exec } = require('child_process');
exec('node --experimental-strip-types --test "D:\\piyush workspace\\tests\\android\\member-management.test.mjs"', (error, stdout, stderr) => {
  if (error) {
    console.error(`exec error: ${error.message}`);
    return;
  }
  console.log(stdout);
});