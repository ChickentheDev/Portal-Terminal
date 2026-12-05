import sys, os, time, tty, termios
n = int(sys.argv[2]); fd = sys.stdin.fileno(); old = termios.tcgetattr(fd); tty.setraw(fd)
ts = []
try:
    sys.stdout.write('READY\r\n'); sys.stdout.flush()
    open(sys.argv[1] + '.ready', 'w').close()
    while len(ts) < n:
        b = os.read(fd, 1); ts.append(time.time())
        os.write(1, b)          # echo like a shell would
finally:
    termios.tcsetattr(fd, termios.TCSADRAIN, old)
open(sys.argv[1], 'w').write('\n'.join(map(repr, ts)))
