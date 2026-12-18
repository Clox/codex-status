#!/usr/bin/env python3
"""Run the process metadata reader with filesystem mutations denied."""
import ctypes
import errno
import os
import sys

# A mount or Landlock namespace prevents reading other processes' /proc/exe.
# Seccomp keeps the host process view while denying file mutations to the reader.
lib = ctypes.CDLL('libseccomp.so.2', use_errno=True)
lib.seccomp_init.argtypes = [ctypes.c_uint32]
lib.seccomp_init.restype = ctypes.c_void_p
lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
lib.seccomp_syscall_resolve_name.restype = ctypes.c_int
lib.seccomp_rule_add_array.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p]
lib.seccomp_load.argtypes = [ctypes.c_void_p]
class Compare(ctypes.Structure):
    _fields_ = [('arg', ctypes.c_uint), ('op', ctypes.c_int), ('a', ctypes.c_uint64), ('b', ctypes.c_uint64)]

ctx = lib.seccomp_init(0x7fff0000)
if not ctx:
    raise SystemExit('DEV_PROCESS_READER_SECCOMP_FAILED')
deny = 0x00050000 | errno.EPERM
def rule(name, comparison=None):
    number = lib.seccomp_syscall_resolve_name(name.encode())
    if number < 0:
        return
    pointer = ctypes.byref(comparison) if comparison is not None else None
    if lib.seccomp_rule_add_array(ctx, deny, number, int(comparison is not None), pointer) != 0:
        raise SystemExit('DEV_PROCESS_READER_SECCOMP_RULE_FAILED')

for name in ('creat', 'openat2', 'truncate', 'ftruncate', 'fallocate', 'unlink', 'unlinkat',
             'rename', 'renameat', 'renameat2', 'mkdir', 'mkdirat', 'rmdir', 'link', 'linkat',
             'symlink', 'symlinkat', 'mknod', 'mknodat', 'chmod', 'fchmod', 'fchmodat', 'fchmodat2',
             'chown', 'fchown', 'lchown', 'fchownat', 'utime', 'utimes', 'futimesat', 'utimensat',
             'setxattr', 'lsetxattr', 'fsetxattr', 'removexattr', 'lremovexattr', 'fremovexattr',
             'mount', 'umount2', 'open_by_handle_at', 'io_uring_setup', 'ptrace', 'connect',
             'kill', 'pidfd_send_signal', 'process_vm_writev'):
    rule(name)
for name, arg in (('open', 1), ('openat', 2)):
    for flag in (1, 2, os.O_CREAT, os.O_TRUNC, os.O_APPEND, 0x400000):
        rule(name, Compare(arg, 7, flag, flag))
if lib.seccomp_load(ctx) != 0:
    raise SystemExit('DEV_PROCESS_READER_SECCOMP_LOAD_FAILED')
os.execv(sys.argv[1], sys.argv[1:])
