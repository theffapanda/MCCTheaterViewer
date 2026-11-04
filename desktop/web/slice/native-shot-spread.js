// Halo 3 barrel-fire error cone, halo3.dll retail b209d845. Pure functions, no
// renderer state. NOT WIRED: the draw index a shot uses inside its update is a
// code-derived model that has not been validated against MCC (see
// drawIndexModel below), so callers must not present results as recorded.
//
// Native rules transcribed here:
//  - Simulation RNG: 4-byte state behind TLS block +0x550 ("random math",
//    init 0x18010954C). Step 0x180109681: x = x*0x19660D + 0x3C6EF35F (u32).
//    Game start 0x1800EE830 seeds it from game_options+0x10 (film flmh +0x130).
//  - Film: each update's recorded `random` is the state BEFORE that update's
//    simulation. game_tick 0x1800EF120 calls 0x1800361A8 -> 0x1800387AC first,
//    which copies [TLS+0x550] into update+0x894 (and game time into +0x890),
//    and 0x1800362F8 compares the update's +0x894 with the live state before
//    0x1800366FC applies the update (player actions, machines, both queues).
//  - Error cone 0x180109648(seed*, ..., forward*, min, max, out*): draw 1 picks
//    row ((x>>>16)*0x402)>>>16 of the 1026-row unit-vector table 0x18078CE10;
//    axis = normalize(forward x row) (0x1800212AC, |len| < 1e-4 -> no rotation);
//    only if len > 0, draw 2 gives angle = (x>>>16)*(1/65535)*(max-min)+min and
//    0x18009FB70 rotates forward about axis by sinf/cosf(angle).
//  - Barrel fire 0x1803683A0, 0x180369155..0x1803692C4: min/max angles from the
//    barrel block (see barrelErrorAngles). Skipped when barrel flag bit 5 and
//    byte [r15+0x172] bit 7 are both set (0x180369241..18036925A); barrels with
//    flag bit 7 reuse projectile 0's direction for later projectiles
//    (0x1803692E1..180369309).
const f=Math.fround;
const TABLE_B64=
'AAAAAAAAAAAAAIA/AAAAAAAAgD8AAAAAAACAPwAAAAAAAAAAAAAAAAAAgL8AAAAAAACAvwAAAAAAAAAAAAAAAAAAAAAAAIC/HTuIPQAAAADWbn8/q9AQPgAA'+
 'AABdbX0/s0FmPgAAAACwcXk/o+ihPgAAAADk3HI//d3TPgAAAAC/DWk/A7YDPwAAAACphFs/PSsdPwAAAAD5Eko/9wQ1PwAAAAD3BDU/+RJKPwAAAAA9Kx0/'+
 'qYRbPwAAAAADtgM/vw1pPwAAAAD93dM+5NxyPwAAAACj6KE+sHF5PwAAAACzQWY+XW19PwAAAACr0BA+1m5/PwAAAAAdO4g9AAAAAB07iD3Wbn8/AAAAAKvQ'+
 'ED5dbX0/AAAAALNBZj6wcXk/AAAAAKPooT7k3HI/AAAAAP3d0z6/DWk/AAAAAAO2Az+phFs/AAAAAD0rHT/5Eko/AAAAAPcENT/3BDU/AAAAAPkSSj89Kx0/'+
 'AAAAAKmEWz8DtgM/AAAAAL8NaT/93dM+AAAAAOTccj+j6KE+AAAAALBxeT+zQWY+AAAAAF1tfT+r0BA+AAAAANZufz8dO4g9k4uRPZOLkT0xtH4/RkIbPkZC'+
 'mz2QS3w/RkKbPUZCGz6QS3w/h4x3Pi0IpT12jHc/Qx0mPkMdJj4GLHk/LQilPYeMdz52jHc/aVauPopWrj27tm8/wLCEPqvrMD7pQ3M/q+swPsCwhD7pQ3M/'+
 'ilauPWlWrj67tm8/DhDkPj9ztj0fEGQ/rvS6Pq70Oj7qsWk/a2aNPmtmjT7Oqms/rvQ6Pq70uj7qsWk/P3O2PQ4Q5D4fEGQ/e2YNP2GIvD2xGVQ/Fhb0PgdF'+
 'Qz59rVs/T+vGPowwlT7ByF8/jDCVPk/rxj7ByF8/w0RDPhYW9D59rVs/YYi8PXtmDT+xGVQ/D9YnP0rQvz0Y0D8/+Z0WP6LSSD6z0kg/qUwBP9gomz4V4U4/'+
 '4gXRPuIF0T7zBVE/2CibPqlMAT8V4U4/otJIPvmdFj+z0kg/StC/PQ/WJz8Y0D8/GNA/P0rQvz0P1ic/M28xP2DISj4zbzE/Jm0ePxZtnj6q1Dg/fewGP87g'+
 '1z645Dw/zuDXPn3sBj+45Dw/Fm2ePiZtHj+q1Dg/HchKPjNvMT8zbzE/StC/PRjQPz8P1ic/sRlUP2GIvD17Zg0/s9JIP6LSSD75nRY/qtQ4PxZtnj4mbR4/'+
 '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'+
 'qYRbvwAAAAADtgM/vw1pvwAAAAD93dM+5NxyvwAAAACj6KE+sHF5vwAAAACzQWY+XW19vwAAAACr0BA+1m5/vwAAAAAdO4g9k4uRvZOLkb0xtH4/RkIbvkZC'+
 'm72QS3w/RkKbvUZCG76QS3w/h4x3vi0Ipb12jHc/Qx0mvkMdJr4GLHk/LQilvYeMd752jHc/aVauvopWrr27tm8/wLCEvqvrML7pQ3M/q+swvsCwhL7pQ3M/'+
 'ilauvWlWrr67tm8/DhDkvj9ztr0fEGQ/rvS6vq70Or7qsWk/a2aNvmtmjb7Oqms/rvQ6vq70ur7qsWk/P3O2vQ4Q5L4fEGQ/e2YNv2GIvL2xGVQ/Fhb0vgdF'+
 'Q759rVs/T+vGvowwlb7ByF8/jDCVvk/rxr7ByF8/w0RDvhYW9L59rVs/YYi8vXtmDb+xGVQ/D9Ynv0rQv70Y0D8/+Z0Wv6LSSL6z0kg/qUwBv9gom74V4U4/'+
 '4gXRvuIF0b7zBVE/2CibvqlMAb8V4U4/otJIvvmdFr+z0kg/StC/vQ/WJ78Y0D8/GNA/v0rQv70P1ic/M28xv2DISr4zbzE/Jm0evxZtnr6q1Dg/fewGv87g'+
 '17645Dw/zuDXvn3sBr+45Dw/Fm2eviZtHr+q1Dg/HchKvjNvMb8zbzE/StC/vRjQP78P1ic/sRlUv2GIvL17Zg0/s9JIv6LSSL75nRY/qtQ4vxZtnr4mbR4/'+
 '9bwjvztR2r71vCM/pwYKv6cGCr+YoSU/O1HavvW8I7/1vCM/Fm2evqrUOL8mbR4/otJIvrPSSL/5nRY/YYi8vbEZVL97Zg0/HxBkvz9ztr0OEOQ+fa1bvwdF'+
 'Q74WFvQ+FeFOv9gom76pTAE/uOQ8v87g17597AY/mKElv6cGCr+nBgo/pwYKv5ihJb+nBgo/zuDXvrjkPL997AY/2CibvhXhTr+pTAE/B0VDvn2tW78WFvQ+'+
 'P3O2vR8QZL8OEOQ+u7Zvv4pWrr1pVq4+6rFpv670Or6u9Lo+wchfv4wwlb5P68Y+8wVRv+IF0b7iBdE+uOQ8v33sBr/O4Nc+9bwjv/W8I787Udo+fewGv7jk'+
 'PL/O4Nc+4gXRvvMFUb/iBdE+jDCVvsHIX79P68Y+rvQ6vuqxab+u9Lo+ilauvbu2b79pVq4+h4x3vy0Ipb2HjHc+6UNzv6vrML7AsIQ+zqprv2tmjb5rZo0+'+
 'wchfv0/rxr6MMJU+FeFOv6lMAb/YKJs+qtQ4vyZtHr8WbZ4+Jm0ev6rUOL8WbZ4+qUwBvxXhTr/YKJs+T+vGvsHIX7+MMJU+a2aNvs6qa79rZo0+q+swvulD'+
 'c7/AsIQ+LQilvYeMd7+HjHc+f0t8v0ZCm71GQhs+Fyx5v0MdJr5DHSY+6UNzv8CwhL6r6zA+6rFpv670ur6u9Do+fa1bvxYW9L4HRUM+s9JIv/mdFr+i0kg+'+
 'M28xvzNvMb9gyEo++Z0Wv7PSSL+i0kg+Fhb0vn2tW78HRUM+rvS6vuqxab+u9Do+wLCEvulDc7+r6zA+Qx0mvhcseb9DHSY+RkKbvX9LfL9GQhs+MbR+v5OL'+
 'kb2Ti5E9f0t8v0ZCG75GQps9h4x3v4eMd74tCKU9u7Zvv2lWrr6KVq49HxBkvw4Q5L4/c7Y9sRlUv3tmDb9hiLw9GNA/vw/WJ79K0L89D9YnvxjQP79K0L89'+
 'e2YNv7EZVL9hiLw9DhDkvh8QZL8/c7Y9aVauvru2b7+KVq49h4x3voeMd78tCKU9RkIbvn9LfL9GQps9k4uRvTG0fr+Ti5E9HTuIvdZuf78AAAAAq9AQvl1t'+
 'fb8AAAAAs0FmvrBxeb8AAAAAo+ihvuTccr8AAAAA/d3Tvr8Nab8AAAAAA7YDv6mEW78AAAAAPSsdv/kSSr8AAAAA9wQ1v/cENb8AAAAA+RJKvz0rHb8AAAAA'+
 'qYRbvwO2A78AAAAAvw1pv/3d074AAAAA5Nxyv6Poob4AAAAAsHF5v7NBZr4AAAAAXW19v6vQEL4AAAAA1m5/vx07iL0AAAAAk4uRvZOLkT0xtH4/RkKbvUZC'+
 'Gz6QS3w/RkIbvkZCmz2QS3w/LQilvYeMdz52jHc/Qx0mvkMdJj4GLHk/h4x3vi0IpT12jHc/ilauvWlWrj67tm8/q+swvsCwhD7pQ3M/wLCEvqvrMD7pQ3M/'+
 'aVauvopWrj27tm8/P3O2vQ4Q5D4fEGQ/rvQ6vq70uj7qsWk/a2aNvmtmjT7Oqms/rvS6vq70Oj7qsWk/DhDkvj9ztj0fEGQ/YYi8vXtmDT+xGVQ/B0VDvhYW'+
 '9D59rVs/jDCVvk/rxj7ByF8/T+vGvowwlT7ByF8/Fhb0vsNEQz59rVs/e2YNv2GIvD2xGVQ/StC/vQ/WJz8Y0D8/otJIvvmdFj+z0kg/2CibvqlMAT8V4U4/'+
 '4gXRvuIF0T7zBVE/qUwBv9gomz4V4U4/+Z0Wv6LSSD6z0kg/D9Ynv0rQvz0Y0D8/StC/vRjQPz8P1ic/YMhKvjNvMT8zbzE/Fm2eviZtHj+q1Dg/zuDXvn3s'+
 'Bj+45Dw/fewGv87g1z645Dw/Jm0evxZtnj6q1Dg/M28xvx3ISj4zbzE/GNA/v0rQvz0P1ic/YYi8vbEZVD97Zg0/otJIvrPSSD/5nRY/Fm2evqrUOD8mbR4/'+
 'O1HavvW8Iz/1vCM/pwYKv6cGCj+YoSU/9bwjvztR2j71vCM/qtQ4vxZtnj4mbR4/s9JIv6LSSD75nRY/sRlUv2GIvD17Zg0/P3O2vR8QZD8OEOQ+B0VDvn2t'+
 'Wz8WFvQ+2CibvhXhTj+pTAE/zuDXvrjkPD997AY/pwYKv5ihJT+nBgo/mKElv6cGCj+nBgo/uOQ8v87g1z597AY/FeFOv9gomz6pTAE/fa1bvwdFQz4WFvQ+'+
 'HxBkvz9ztj0OEOQ+ilauvbu2bz9pVq4+rvQ6vuqxaT+u9Lo+jDCVvsHIXz9P68Y+4gXRvvMFUT/iBdE+fewGv7jkPD/O4Nc+9bwjv/W8Iz87Udo+uOQ8v33s'+
 'Bj/O4Nc+8wVRv+IF0T7iBdE+wchfv4wwlT5P68Y+6rFpv670Oj6u9Lo+u7Zvv4pWrj1pVq4+LQilvYeMdz+HjHc+q+swvulDcz/AsIQ+a2aNvs6qaz9rZo0+'+
 'T+vGvsHIXz+MMJU+qUwBvxXhTj/YKJs+Jm0ev6rUOD8WbZ4+qtQ4vyZtHj8WbZ4+FeFOv6lMAT/YKJs+wchfv0/rxj6MMJU+zqprv2tmjT5rZo0+6UNzv6vr'+
 'MD7AsIQ+h4x3vy0IpT2HjHc+RkKbvX9LfD9GQhs+Qx0mvhcseT9DHSY+wLCEvulDcz+r6zA+rvS6vuqxaT+u9Do+Fhb0vn2tWz8HRUM++Z0Wv7PSSD+i0kg+'+
 'M28xvzNvMT9gyEo+s9JIv/mdFj+i0kg+fa1bvxYW9D4HRUM+6rFpv670uj6u9Do+6UNzv8CwhD6r6zA+Fyx5v0MdJj5DHSY+f0t8v0ZCmz1GQhs+k4uRvTG0'+
 'fj+Ti5E9RkIbvn9LfD9GQps9h4x3voeMdz8tCKU9aVauvru2bz+KVq49DhDkvh8QZD8/c7Y9e2YNv7EZVD9hiLw9D9YnvxjQPz9K0L89GNA/vw/WJz9K0L89'+
 'sRlUv3tmDT9hiLw9HxBkvw4Q5D4/c7Y9u7Zvv2lWrj6KVq49h4x3v4eMdz4tCKU9f0t8v0ZCGz5GQps9MbR+v5OLkT2Ti5E9HTuIvdZufz8AAAAAq9AQvl1t'+
 'fT8AAAAAs0FmvrBxeT8AAAAAo+ihvuTccj8AAAAA/d3Tvr8NaT8AAAAAA7YDv6mEWz8AAAAAPSsdv/kSSj8AAAAA9wQ1v/cENT8AAAAA+RJKvz0rHT8AAAAA'+
 'qYRbvwO2Az8AAAAAvw1pv/3d0z4AAAAA5Nxyv6PooT4AAAAAsHF5v7NBZj4AAAAAXW19v6vQED4AAAAA1m5/vx07iD0AAAAA1m5/vwAAAAAdO4i9XW19vwAA'+
 'AACr0BC+sHF5vwAAAACzQWa+5NxyvwAAAACj6KG+vw1pvwAAAAD93dO+qYRbvwAAAAADtgO/+RJKvwAAAAA9Kx2/9wQ1vwAAAAD3BDW/PSsdvwAAAAD5Ekq/'+
 'A7YDvwAAAACphFu//d3TvgAAAAC/DWm/o+ihvgAAAADk3HK/s0FmvgAAAACwcXm/q9AQvgAAAABdbX2/HTuIvQAAAADWbn+/AAAAANZufz8dO4i9AAAAAF1t'+
 'fT+r0BC+AAAAALBxeT+zQWa+AAAAAOTccj+j6KG+AAAAAL8NaT/93dO+AAAAAKmEWz8DtgO/AAAAAPkSSj89Kx2/AAAAAPcENT/3BDW/AAAAAD0rHT/5Ekq/'+
 'AAAAAAO2Az+phFu/AAAAAP3d0z6/DWm/AAAAAKPooT7k3HK/AAAAALNBZj6wcXm/AAAAAKvQED5dbX2/AAAAAB07iD3Wbn+/k4uRvZOLkT0xtH6/RkIbvkZC'+
 'mz2QS3y/RkKbvUZCGz6QS3y/h4x3vi0IpT12jHe/Qx0mvkMdJj4GLHm/LQilvYeMdz52jHe/aVauvopWrj27tm+/wLCEvqvrMD7pQ3O/q+swvsCwhD7pQ3O/'+
 'ilauvWlWrj67tm+/DhDkvj9ztj0fEGS/rvS6vq70Oj7qsWm/a2aNvmtmjT7Oqmu/rvQ6vq70uj7qsWm/P3O2vQ4Q5D4fEGS/e2YNv2GIvD2xGVS/Fhb0vgdF'+
 'Qz59rVu/T+vGvowwlT7ByF+/jDCVvk/rxj7ByF+/w0RDvhYW9D59rVu/YYi8vXtmDT+xGVS/D9Ynv0rQvz0Y0D+/+Z0Wv6LSSD6z0ki/qUwBv9gomz4V4U6/'+
 '4gXRvuIF0T7zBVG/2CibvqlMAT8V4U6/otJIvvmdFj+z0ki/StC/vQ/WJz8Y0D+/GNA/v0rQvz0P1ie/M28xv2DISj4zbzG/Jm0evxZtnj6q1Di/fewGv87g'+
 '1z645Dy/zuDXvn3sBj+45Dy/Fm2eviZtHj+q1Di/HchKvjNvMT8zbzG/StC/vRjQPz8P1ie/sRlUv2GIvD17Zg2/s9JIv6LSSD75nRa/qtQ4vxZtnj4mbR6/'+
 '9bwjvztR2j71vCO/pwYKv6cGCj+YoSW/O1HavvW8Iz/1vCO/Fm2evqrUOD8mbR6/otJIvrPSSD/5nRa/YYi8vbEZVD97Zg2/HxBkvz9ztj0OEOS+fa1bvwdF'+
 'Qz4WFvS+FeFOv9gomz6pTAG/uOQ8v87g1z597Aa/mKElv6cGCj+nBgq/pwYKv5ihJT+nBgq/zuDXvrjkPD997Aa/2CibvhXhTj+pTAG/B0VDvn2tWz8WFvS+'+
 'P3O2vR8QZD8OEOS+u7Zvv4pWrj1pVq6+6rFpv670Oj6u9Lq+wchfv4wwlT5P68a+8wVRv+IF0T7iBdG+uOQ8v33sBj/O4Ne+9bwjv/W8Iz87Udq+fewGv7jk'+
 'PD/O4Ne+4gXRvvMFUT/iBdG+jDCVvsHIXz9P68a+rvQ6vuqxaT+u9Lq+ilauvbu2bz9pVq6+h4x3vy0IpT2HjHe+6UNzv6vrMD7AsIS+zqprv2tmjT5rZo2+'+
 'wchfv0/rxj6MMJW+FeFOv6lMAT/YKJu+qtQ4vyZtHj8WbZ6+Jm0ev6rUOD8WbZ6+qUwBvxXhTj/YKJu+T+vGvsHIXz+MMJW+a2aNvs6qaz9rZo2+q+swvulD'+
 'cz/AsIS+LQilvYeMdz+HjHe+f0t8v0ZCmz1GQhu+Fyx5v0MdJj5DHSa+6UNzv8CwhD6r6zC+6rFpv670uj6u9Dq+fa1bvxYW9D4HRUO+s9JIv/mdFj+i0ki+'+
 'M28xvzNvMT9gyEq++Z0Wv7PSSD+i0ki+Fhb0vn2tWz8HRUO+rvS6vuqxaT+u9Dq+wLCEvulDcz+r6zC+Qx0mvhcseT9DHSa+RkKbvX9LfD9GQhu+MbR+v5OL'+
 'kT2Ti5G9f0t8v0ZCGz5GQpu9h4x3v4eMdz4tCKW9u7Zvv2lWrj6KVq69HxBkvw4Q5D4/c7a9sRlUv3tmDT9hiLy9GNA/vw/WJz9K0L+9D9YnvxjQPz9K0L+9'+
 'e2YNv7EZVD9hiLy9DhDkvh8QZD8/c7a9aVauvru2bz+KVq69h4x3voeMdz8tCKW9RkIbvn9LfD9GQpu9k4uRvTG0fj+Ti5G9AAAAANZuf78dO4i9AAAAAF1t'+
 'fb+r0BC+AAAAALBxeb+zQWa+AAAAAOTccr+j6KG+AAAAAL8Nab/93dO+AAAAAKmEW78DtgO/AAAAAPkSSr89Kx2/AAAAAPcENb/3BDW/AAAAAD0rHb/5Ekq/'+
 'AAAAAAO2A7+phFu/AAAAAP3d076/DWm/AAAAAKPoob7k3HK/AAAAALNBZr6wcXm/AAAAAKvQEL5dbX2/AAAAAB07iL3Wbn+/k4uRvZOLkb0xtH6/RkKbvUZC'+
 'G76QS3y/RkIbvkZCm72QS3y/LQilvYeMd752jHe/Qx0mvkMdJr4GLHm/h4x3vi0Ipb12jHe/ilauvWlWrr67tm+/q+swvsCwhL7pQ3O/wLCEvqvrML7pQ3O/'+
 'aVauvopWrr27tm+/P3O2vQ4Q5L4fEGS/rvQ6vq70ur7qsWm/a2aNvmtmjb7Oqmu/rvS6vq70Or7qsWm/DhDkvj9ztr0fEGS/YYi8vXtmDb+xGVS/B0VDvhYW'+
 '9L59rVu/jDCVvk/rxr7ByF+/T+vGvowwlb7ByF+/Fhb0vsNEQ759rVu/e2YNv2GIvL2xGVS/StC/vQ/WJ78Y0D+/otJIvvmdFr+z0ki/2CibvqlMAb8V4U6/'+
 '4gXRvuIF0b7zBVG/qUwBv9gom74V4U6/+Z0Wv6LSSL6z0ki/D9Ynv0rQv70Y0D+/StC/vRjQP78P1ie/YMhKvjNvMb8zbzG/Fm2eviZtHr+q1Di/zuDXvn3s'+
 'Br+45Dy/fewGv87g17645Dy/Jm0evxZtnr6q1Di/M28xvx3ISr4zbzG/GNA/v0rQv70P1ie/YYi8vbEZVL97Zg2/otJIvrPSSL/5nRa/Fm2evqrUOL8mbR6/'+
 'O1HavvW8I7/1vCO/pwYKv6cGCr+YoSW/9bwjvztR2r71vCO/qtQ4vxZtnr4mbR6/s9JIv6LSSL75nRa/sRlUv2GIvL17Zg2/P3O2vR8QZL8OEOS+B0VDvn2t'+
 'W78WFvS+2CibvhXhTr+pTAG/zuDXvrjkPL997Aa/pwYKv5ihJb+nBgq/mKElv6cGCr+nBgq/uOQ8v87g17597Aa/FeFOv9gom76pTAG/fa1bvwdFQ74WFvS+'+
 'HxBkvz9ztr0OEOS+ilauvbu2b79pVq6+rvQ6vuqxab+u9Lq+jDCVvsHIX79P68a+4gXRvvMFUb/iBdG+fewGv7jkPL/O4Ne+9bwjv/W8I787Udq+uOQ8v33s'+
 'Br/O4Ne+8wVRv+IF0b7iBdG+wchfv4wwlb5P68a+6rFpv670Or6u9Lq+u7Zvv4pWrr1pVq6+LQilvYeMd7+HjHe+q+swvulDc7/AsIS+a2aNvs6qa79rZo2+'+
 'T+vGvsHIX7+MMJW+qUwBvxXhTr/YKJu+Jm0ev6rUOL8WbZ6+qtQ4vyZtHr8WbZ6+FeFOv6lMAb/YKJu+wchfv0/rxr6MMJW+zqprv2tmjb5rZo2+6UNzv6vr'+
 'ML7AsIS+h4x3vy0Ipb2HjHe+RkKbvX9LfL9GQhu+Qx0mvhcseb9DHSa+wLCEvulDc7+r6zC+rvS6vuqxab+u9Dq+Fhb0vn2tW78HRUO++Z0Wv7PSSL+i0ki+'+
 'M28xvzNvMb9gyEq+s9JIv/mdFr+i0ki+fa1bvxYW9L4HRUO+6rFpv670ur6u9Dq+6UNzv8CwhL6r6zC+Fyx5v0MdJr5DHSa+f0t8v0ZCm71GQhu+k4uRvTG0'+
 'fr+Ti5G9RkIbvn9LfL9GQpu9h4x3voeMd78tCKW9aVauvru2b7+KVq69DhDkvh8QZL8/c7a9e2YNv7EZVL9hiLy9D9YnvxjQP79K0L+9GNA/vw/WJ79K0L+9'+
 'sRlUv3tmDb9hiLy9HxBkvw4Q5L4/c7a9u7Zvv2lWrr6KVq69h4x3v4eMd74tCKW9f0t8v0ZCG75GQpu9MbR+v5OLkb2Ti5G91m5/PwAAAAAdO4i9XW19PwAA'+
 'AACr0BC+sHF5PwAAAACzQWa+5NxyPwAAAACj6KG+vw1pPwAAAAD93dO+qYRbPwAAAAADtgO/+RJKPwAAAAA9Kx2/9wQ1PwAAAAD3BDW/PSsdPwAAAAD5Ekq/'+
 'A7YDPwAAAACphFu//d3TPgAAAAC/DWm/o+ihPgAAAADk3HK/s0FmPgAAAACwcXm/q9AQPgAAAABdbX2/HTuIPQAAAADWbn+/k4uRPZOLkb0xtH6/RkIbPkZC'+
 'm72QS3y/RkKbPUZCG76QS3y/h4x3Pi0Ipb12jHe/Qx0mPkMdJr4GLHm/LQilPYeMd752jHe/aVauPopWrr27tm+/wLCEPqvrML7pQ3O/q+swPsCwhL7pQ3O/'+
 'ilauPWlWrr67tm+/DhDkPj9ztr0fEGS/rvS6Pq70Or7qsWm/a2aNPmtmjb7Oqmu/rvQ6Pq70ur7qsWm/P3O2PQ4Q5L4fEGS/e2YNP2GIvL2xGVS/Fhb0PgdF'+
 'Q759rVu/T+vGPowwlb7ByF+/jDCVPk/rxr7ByF+/w0RDPhYW9L59rVu/YYi8PXtmDb+xGVS/D9YnP0rQv70Y0D+/+Z0WP6LSSL6z0ki/qUwBP9gom74V4U6/'+
 '4gXRPuIF0b7zBVG/2CibPqlMAb8V4U6/otJIPvmdFr+z0ki/StC/PQ/WJ78Y0D+/GNA/P0rQv70P1ie/M28xP2DISr4zbzG/Jm0ePxZtnr6q1Di/fewGP87g'+
 '17645Dy/zuDXPn3sBr+45Dy/Fm2ePiZtHr+q1Di/HchKPjNvMb8zbzG/StC/PRjQP78P1ie/sRlUP2GIvL17Zg2/s9JIP6LSSL75nRa/qtQ4PxZtnr4mbR6/'+
 '9bwjPztR2r71vCO/pwYKP6cGCr+YoSW/O1HaPvW8I7/1vCO/Fm2ePqrUOL8mbR6/otJIPrPSSL/5nRa/YYi8PbEZVL97Zg2/HxBkPz9ztr0OEOS+fa1bPwdF'+
 'Q74WFvS+FeFOP9gom76pTAG/uOQ8P87g17597Aa/mKElP6cGCr+nBgq/pwYKP5ihJb+nBgq/zuDXPrjkPL997Aa/2CibPhXhTr+pTAG/B0VDPn2tW78WFvS+'+
 'P3O2PR8QZL8OEOS+u7ZvP4pWrr1pVq6+6rFpP670Or6u9Lq+wchfP4wwlb5P68a+8wVRP+IF0b7iBdG+uOQ8P33sBr/O4Ne+9bwjP/W8I787Udq+fewGP7jk'+
 'PL/O4Ne+4gXRPvMFUb/iBdG+jDCVPsHIX79P68a+rvQ6Puqxab+u9Lq+ilauPbu2b79pVq6+h4x3Py0Ipb2HjHe+6UNzP6vrML7AsIS+zqprP2tmjb5rZo2+'+
 'wchfP0/rxr6MMJW+FeFOP6lMAb/YKJu+qtQ4PyZtHr8WbZ6+Jm0eP6rUOL8WbZ6+qUwBPxXhTr/YKJu+T+vGPsHIX7+MMJW+a2aNPs6qa79rZo2+q+swPulD'+
 'c7/AsIS+LQilPYeMd7+HjHe+f0t8P0ZCm71GQhu+Fyx5P0MdJr5DHSa+6UNzP8CwhL6r6zC+6rFpP670ur6u9Dq+fa1bPxYW9L4HRUO+s9JIP/mdFr+i0ki+'+
 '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';

export const LCG_MULTIPLIER=0x19660D,LCG_INCREMENT=0x3C6EF35F;
export function lcgNext(x){return (Math.imul(x>>>0,LCG_MULTIPLIER)+LCG_INCREMENT)>>>0;}
// State after `draws` LCG steps from `state` (draws=0 returns state itself).
export function stateAfterDraws(state,draws){let x=state>>>0;for(let i=0;i<draws;i++)x=lcgNext(x);return x;}
// Number of steps from `from` to `to`, or -1 when not reached within `limit`.
export function drawsBetween(from,to,limit=100000){let x=from>>>0;const t=to>>>0;for(let n=0;n<=limit;n++){if(x===t)return n;x=lcgNext(x);}return -1;}

let table=null;
function decodeTable(){
 const bin=typeof atob==='function'?Uint8Array.from(atob(TABLE_B64),c=>c.charCodeAt(0)):Uint8Array.from(Buffer.from(TABLE_B64,'base64'));
 const v=new DataView(bin.buffer,bin.byteOffset,bin.byteLength),rows=[];
 for(let i=0;i<1026;i++)rows.push([v.getFloat32(i*12,true),v.getFloat32(i*12+4,true),v.getFloat32(i*12+8,true)]);
 return rows;
}
export function unitVectorTable(){return table??=decodeTable();}
// 0x1801096A2..1801096AB.
export function tableIndex(state){return ((((state>>>0)>>>16)*0x402)>>>16);}

// 0x1800212AC: returns {length, v}; v is unchanged when |length| < 1e-4.
const EPSILON=f(0.0001);
function normalize3(v){
 const length=f(Math.sqrt(f(f(f(v[0]*v[0])+f(v[1]*v[1]))+f(v[2]*v[2]))));
 if(EPSILON>Math.abs(length))return {length:0,v};
 const inv=f(1/length);return {length,v:[f(v[0]*inv),f(v[1]*inv),f(v[2]*inv)]};
}
// 0x18009FB70(v, axis, sin, cos), operation order as in the disassembly.
function rotate(v,a,s,c){
 const k=f(f(f(f(a[0]*v[0])+f(a[1]*v[1]))+f(a[2]*v[2]))*f(1-c));
 const x=f(f(f(a[0]*k)+f(v[0]*c))-f(f(f(a[2]*v[1])-f(v[2]*a[1]))*s));
 const y=f(f(f(k*a[1])+f(v[1]*c))-f(f(f(a[0]*v[2])-f(v[0]*a[2]))*s));
 const z=f(f(f(k*a[2])+f(v[2]*c))-f(f(f(v[0]*a[1])-f(a[0]*v[1]))*s));
 return [x,y,z];
}
const ANGLE_SCALE=f(1/65535); // [0x180846900] = 0x37800080

// 0x180109648. state: RNG state before the cone; forward: float3 aim; min/max
// in radians. Returns the rotated direction, the draws consumed and the state
// left behind. sinf/cosf are the CRT imports (api-ms-win-crt-math sinf/cosf);
// Math.sin/cos rounded to float may differ from them in the last ulp.
export function errorCone(state,forward,minAngle,maxAngle){
 const fw=forward.map(f);let x=lcgNext(state);
 const row=unitVectorTable()[tableIndex(x)];
 const cross=[f(f(fw[1]*row[2])-f(fw[2]*row[1])),f(f(fw[2]*row[0])-f(fw[0]*row[2])),f(f(fw[0]*row[1])-f(fw[1]*row[0]))];
 const n=normalize3(cross);
 if(!(n.length>0))return {direction:fw,draws:1,state:x,row:tableIndex(x),angle:null};
 x=lcgNext(x);
 const angle=f(f(f(f((x>>>16)*ANGLE_SCALE)*f(f(maxAngle)-f(minAngle))))+f(minAngle));
 return {direction:rotate(fw,n.v,f(Math.sin(angle)),f(Math.cos(angle))),draws:2,state:x,row:tableIndex(lcgNext(state)),angle};
}

// 0x180369155..0x1803692C4 (the [rsp+4Ch] override at 0x180368F0B is not covered).
// barrel: radians, field offsets in the weapon_barrels element:
//   minimumError +0x7C, errorAngle +0x80/+0x84,
//   dualMinimumError +0x64, dualErrorAngle +0x68/+0x6C.
// dualFraction: value of 0x18035DF90 (0 when single-wielded is NOT proven here).
// errorFraction: barrel runtime error at weapon+barrel+0x1CC (0..1), raised by
//   0x18035F484 before barrel fire and lowered per tick by 0x18035F828.
export function barrelErrorAngles(barrel,dualFraction,errorFraction){
 const t=f(dualFraction),one=f(1),u=f(one-t);
 const dualLower=f(barrel.dualErrorAngle?.[0]||0)===0?f(barrel.errorAngle[0]):f(barrel.dualErrorAngle[0]);
 const dualUpper=f(barrel.dualErrorAngle?.[1]||0)===0?f(barrel.errorAngle[1]):f(barrel.dualErrorAngle[1]);
 const lo=f(f(u*f(barrel.errorAngle[0]))+f(dualLower*t));
 const hi=f(f(dualUpper*t)+f(u*f(barrel.errorAngle[1])));
 const max=f(f(f(hi-lo)*f(errorFraction))+lo);
 const min=f(f(u*f(barrel.minimumError||0))+f(t*f(barrel.dualMinimumError||0)));
 return {min,max};
}

// Code-derived (not validated) draw-index model for a weapon_fire event replayed
// through 0x1800910D0. The queues are applied by 0x1800366FC before any other
// per-tick consumer; when the event is the first item in its update whose apply
// can reach a TLS+0x550 consumer, its first projectile's cone starts from the
// update's recorded random. Anything else returns null (index unknown).
export const drawIndexModel={status:'unvalidated',evidence:'halo3.dll static order; no MCC capture of an unrecorded impact yet'};
// priorDrawCapableItems: queue items before this event (same update) whose apply
// can draw (event types 0,1,3,4,5,6,9,10,11,14,15,25,26 by direct-call reach).
export function firstEventShotState(updateRandom,priorDrawCapableItems){
 return priorDrawCapableItems===0?updateRandom>>>0:null;
}
