@echo off
cd /d D:\piyush workspace
node --experimental-strip-types --test tests/android/member-management.test.mjs 2>&1 > test-output.txt
findstr /r "^\s*FAIL\|^\s*PASS\|^\s*Test" test-output.txt | head -50