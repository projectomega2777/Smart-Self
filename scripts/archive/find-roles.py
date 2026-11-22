import sys
with open('D:\\piyush workspace\\src\\components\\members\\MemberManagement.tsx', 'r') as f:
    content = f.read()
print(content.count('UserRole'))
print(content.count('INVITABLE_ROLES'))
print(content.count('ASSIGNABLE_ROLES'))
# Show lines with UserRole
for i, line in enumerate(content.split('\n'), 1):
    if 'UserRole' in line:
        print(f'{i}: {line}')
for i, line in enumerate(content.split('\n'), 1):
    if 'INVITABLE_ROLES' in line:
        print(f'{i}: {line}')
for i, line in enumerate(content.split('\n'), 1):
    if 'ASSIGNABLE_ROLES' in line:
        print(f'{i}: {line}')