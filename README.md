# hinge-generator
Generates an 'up and over' hinge configuration for a box with lid. The mechanism is based on a four bar linkage. The objective is to design a hinge that is both functional and pleasing to the user, and then to generate a template that helps the user build such a box.

This particular box and lid are designed such that the lid swings up and over the box and sits on the top, displaying its contents and acting like a display as well as a container.

Project designed by Hugo Grimmett, 2025.

Project plan:
- Visualise a box that is configurable by the user. The box has the following parameters: height (h), width (w), and the lid has depth (d) and angle (alpha). In the open position, there is a gap (g) between the back of the lid and the back of the box.
- Visualise the pivot points of the 4 bar linkage, allowing the user to choose their position given some geometric constraints. 
- Compute, and indicate to the user, whether the chosen configuration meets the requirements of being a valid hinge that meets the required motion. If the hinge is valid, then animate its motion.
- Allow the user to create a template which allows them to test or build this hinge design. The template should be at least a to-scale PDF that indicates (a) the positions of the 4-bar linkage pivot points relative to the box and lid, and (b) the lenghts of the input and output rods.
- As an extension, offer the generation of a file that can be given to a 3D printer to test the hinge mechanism prior to box manufacture.

## Features to add

- [ ] Better legibility on "open lid" and "closed lid" text
- [x] Animation restarts when scrolling - looks ungraceful
- [ ] Lock the pivot points in proportionally to the lid when changing the box parameters
- [ ] Throw a canvas warning when the lower rod comes close to the other rod's pivots
- [x] Check for collisions and rod-to-pivot clearance instantly when config is changed, rather than waiting for animation to finish
- [ ] Throw a warning if input or output link are colinear with the follower, since this leads to linkage instability

## Running it

Run `./launch_site.sh`, which serves the folder at http://localhost:8000.

In the page, "Depth" is `width` in the code and the URL, and "Lid depth" is `depth`.

## Tests

The geometry, measurements and STL pin layout have tests that run in Node, with no packages to install:

```
node --test tests/
```

## Test cases

Box rotates the wrong way (and collides): http://localhost:8000/?height=30.000&width=40.000&depth=15.000&alphaDeg=75.000&gap=6.000&rcx=8.090&rcy=19.490&bcx=10.030&bcy=29.200&rbd=-14.474&bbd=9.693

Collision: http://localhost:8000/?height=30.000&width=40.000&depth=10.000&alphaDeg=75.000&gap=1.000&rcx=6.760&rcy=17.910&bcx=2.410&bcy=18.170&rbd=-3.431&bbd=-8.424

Default design: http://localhost:8000/?height=30.000&width=40.000&depth=10.000&alphaDeg=75.000&gap=1.000&rcx=2.500&rcy=15.000&bcx=5.000&bcy=26.667&rbd=-6.000&bbd=6.000

This one can't be manufactured because the rod collides with the axle: https://grimmett.io/hinge-generator/?height=35.000&width=50.000&depth=21.000&alphaDeg=75.000&gap=1.000&rcx=16.313&rcy=24.138&bcx=4.861&bcy=31.641&rbd=-5.063&bbd=2.693

Links made before December 2026 save the angle as `alpha` in radians; they still load.
